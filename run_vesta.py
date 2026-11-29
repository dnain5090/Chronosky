"""Run the three paired August DR1 visits via the public engine interface."""
import argparse
import json
from pathlib import Path
from orbithunter.search import search

def one(folder, pattern):
    files=sorted(folder.rglob(pattern))
    if len(files)!=1:
        raise SystemExit(f"Expected one {pattern} in {folder}; found {len(files)}. Use the explicit search CLI to choose versions.")
    return files[0]

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--base",type=Path,default=Path.home()/"Downloads/NASA_Data")
    parser.add_argument("--out",type=Path,default=Path("vesta_candidates.json"))
    args=parser.parse_args()
    visits=("0105","0225","0347")
    obs=args.base/"Vesta"
    cal=args.base/"calibration"
    groups=[[one(obs,f"level2_2025W32_1A_{v}_1D{d}_*.fits") for v in visits] for d in (3,6)]
    result=search(*groups,one(cal,"spectral_wcs_D6_*.fits"),one(cal,"solid_angle_pixel_map_D6_*.fits"))
    args.out.write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    print(f"{len(result['candidates'])} D3 candidates written to {args.out}")
