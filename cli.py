import argparse
import json
from pathlib import Path
from .scoring import csv_groups, score


def main():
    parser=argparse.ArgumentParser(description="OrbitHunter three-visit scientific engine")
    sub=parser.add_subparsers(dest="action",required=True)
    audit=sub.add_parser("audit",help="Re-score Vesta export by fixed position")
    audit.add_argument("csv")
    run=sub.add_parser("search",help="Blind search over three paired DR1 visits")
    run.add_argument("--d3",nargs=3,required=True)
    run.add_argument("--d6",nargs=3,required=True)
    run.add_argument("--wave",required=True)
    run.add_argument("--angle",required=True)
    for key,val in dict(speed_min=2.,speed_max=90.,radius=6.,stationary_radius=3.,
                        sigma=2.,threshold=5.,alpha0=507100.,beta=8.4144).items():
        run.add_argument("--"+key.replace("_","-"),type=float,default=val)
    for cmd in (audit,run): cmd.add_argument("--out",type=Path)
    args=vars(parser.parse_args())
    out=args.pop("out")
    if args.pop("action")=="audit":
        groups=csv_groups(args["csv"],"position_id")
        result={key:score(groups.get(key,[None]*3),index) for index,key in enumerate("ABC")}
    else:
        from .search import search
        result=search(**args)
    data=json.dumps(result,allow_nan=False,indent=2)
    if out: out.write_text(data+"\n")
    else: print(data)

if __name__=="__main__": main()
