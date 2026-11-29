# OrbitHunter scientific engine

Direct Link - https://orbithunter-infrared.vercel.app/#home

A standalone Python package for a blind, three-visit short-arc search in paired full-frame SPHEREx DR1 D3/D6 images. A source catalogue from D3 proposes paths. D6 tests each proposed path against the stationary sky. Input ephemerides are used only by the separate evaluator. There is no frontend or hosted service.

## Install and run

From the unzipped OrbitHunter directory, with Python 3.11 or later:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install .
python validation.py
python run_vesta.py
python -m orbithunter.benchmark vesta_candidates.json examples/vesta-reference.json
```

The Vesta launcher uses ~/Downloads/NASA_Data/Vesta and ~/Downloads/NASA_Data/calibration. It selects the six August 4–5 frames by observation ID without using a target position. The August 17 pair is excluded. To use another field, pass three D3 paths and three D6 paths with the D6 spectral WCS and solid-angle FITS:

```sh
orbithunter search --d3 D3a.fits D3b.fits D3c.fits --d6 D6a.fits D6b.fits D6c.fits --wave spectral_wcs_D6.fits --angle solid_angle_pixel_map_D6.fits --out field.json
orbithunter audit examples/vesta_9cell_d6.csv
python -m orbithunter.calibrate examples/controls_d6.csv --seed 5071
```

## App integration

```python
from orbithunter.search import search
result = search(d3_paths, d6_paths, wavelength_map_path, solid_angle_map_path)
for candidate in result["candidates"]:
    positions = candidate["positions_deg"]   # temporal order, degrees ICRS
    evidence = candidate["d6"][1]["contrast"]
    if evidence["status"] == "ok":
        display_score = evidence["z5"]
    else:
        display_reason = evidence["reason"]
```

For existing photometry, call `orbithunter.scoring.score(cells, target=1)`. Each input dictionary supplies flux_ujy, flux_err_ujy, cwave_um, cband_um and usable_weight_frac. Set reason on any invalid measurement, including independently established blends. Null cells are supported. Formal errors exclude additional systematics. Return signed scores as evidence, not probabilities. An unavailable score is JSON null in the candidate summary. Keep D3 candidates visible in this case.

## Detection and measurement

Native D3 variance-normalized local peaks above 5 formal sigma are centroided and projected into a tangent plane. The search removes stationary coincidences within 3 arcsec, indexes endpoint pairs by angular speed (2–90 arcsec/hour), and gates the middle detection within 6 arcsec of the interpolated location. Command-line switches expose these survey-selection assumptions. All three D3 detections are required. Missed detections, saturated sources, stationary coincidences and curved paths can therefore be lost. Crowded fields can generate many candidate triples.

Positions and angular velocities come from a straight-line fit with a configurable common per-axis position error (default 2 arcsec). The reported one-hour predictive uncertainty is conditional on that motion model, excludes parallax and acceleration and has not been calibrated on independent asteroids.

D6 signed photometry uses a fixed sky position, the nearest detector-zone native-phase ePSF, a 3-pixel source core and a 5–8-pixel sky annulus, with a joint variance-weighted planar background. ZODI is left in the IMAGE background. A failed peak, less than 70% of squared template weight or less than half of the sky ring yields unavailable evidence. SOURCE and OUTLIER are excluded from the sky ring only. Flux is in microJy, CWAVE and CBAND in microns. Maps must be appropriate full-frame D6 products, with a solid-angle unit convertible to steradians. Inspect independently known blends before interpreting scores; the pipeline does not deblend unresolved neighbours.

At each of the three positions, interpolate or extrapolate the stationary scene in wavelength using the two off-visits. For contrast vector c, the formal variance is the sum of squared products of coefficients and formal errors. Extra variance equals minus one half of c-transpose D c, with D_ij = (alpha0 + beta times scene_flux squared) times absolute wavelength difference. Fixed defaults of 507100 and 8.4144 are the user's supplied fit in microJy units. Use the same contrast in Rows 4 and 5. CBAND is returned for auditing. Apply calibrated significance only within comparable D6 wavelength, bandwidth, brightness and background conditions. Score transfer outside this sequence is unvalidated.

Each candidate includes all nine cell fits, all three contrasts, the middle-position five-row scores, motion fit, predicted location and epochs. The primary contrast is the middle visit. Sorting places scored trajectories by decreasing Z5, with motion fit breaking ties.

## Validation and interpretation

- examples/synthetic-validation.json is the reproducible seed-744 run from validation.py. It exercises real FITS I/O on synthetic detector images: WCS, source extraction, blind linking with stationary stars, calibration, all five scores, prediction, an original-field control and a separate native-pixel injection. This is a software regression, not a sensitivity estimate.
- examples/vesta_9cell_d6.csv and controls_d6.csv are supplied measurements. The Vesta audit yields missing A1 and inadequate B2/C3 weight. A high fitted flux in those cells is unusable.
- examples/control-refit.json is a separate seeded refit on the supplied controls, with conservative core-flag screening and 64 held-out sites. It is not the original author split. It exports both site lists, exclusions, coefficients, log likelihood and 68/95 percent coverage. Use --approved to supply independently audited site IDs. Group geographically correlated sites by field for external validation.
- The user reported 98/100 recovery at Z5 >= 3.5 and 0/67 stellar false positives in their blinded 7-sigma trial. Their original injection coordinates, split and executable were not supplied in this package. Those numbers are external results, not reproduced by the synthetic regression or the independent refit.
- To test a held-out real field, run search before revealing its truth list. Truth JSON uses the Vesta reference schema with one trajectory per object. The evaluator requires agreement at all three visits, counts duplicate associations separately, and includes ties at the 80 percent threshold. Unmatched candidates in partially labelled real data are unverified; only complete ground truth supports interpreting them as false. Fixed operating points for motion (all proposals), binary (pass), and continuous/Z4/Z5 (3.5) use their own score scales. Matched-recall thresholds computed on the test field describe its curve, not deployable calibrated cutoffs.
- For new injections use python -m orbithunter.inject --help. Supply held-out paths in the same JSON schema, independent of training and with no overlapping stamps. It searches the unmodified field and temporary injected copies with identical settings. D6 brightness is set from seven times the pre-injection formal contrast error, D3 brightness is explicit. Injection assumes background-dominated noise; source shot noise, rotation and trailing are not simulated. The original-field comparison estimates chance alignment at those trial positions. For star/blank false-positive fractions use a separately labelled held-out sample; for false candidates per field use complete null-field controls. Preserve rejected injection counts.
- Vesta's complete real FITS pipeline and an independent unsaturated asteroid still require verification on accessible data. No survey-wide false-track rate or blind real-object discovery is claimed.

## Reference documentation

[SPHEREx DR1 data products](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/) · [IRSA effective PSF tutorial](https://caltech-ipac.github.io/irsa-tutorials/spherex-psf/) · [SPHEREx explanatory supplement and flags](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/SPHEREx_Expsupp.pdf)
