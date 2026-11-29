"""Build three QR2 frames from IRSA's comet observation manifest and download list."""
import concurrent.futures
import io
import re

import httpx
from astropy.table import Table

from scripts.build_examples import ASSETS, save_sequence, write
import json

IRSA = "https://irsa.ipac.caltech.edu/data/SPHEREx/docs/comet3iatlas/"
VISITS = ("2025W50_2A_0741_2", "2025W50_2A_0755_2", "2025W50_2A_0797_3")
CENTER = (166.827, 5.278)


def get(url, **kwargs):
    response = httpx.get(url, timeout=30, **kwargs)
    response.raise_for_status()
    return response.content


def build():
    table = Table.read(io.BytesIO(get(IRSA + "obscore_3I_Atlas.vot")), format="votable")
    script = get(IRSA + "3IATLASImages-curl.sh").decode()
    options = {row["obs_id"]: row for row in table if row["spherex_detector"] == "D3"}
    rows = []
    for name in VISITS:
        observation, exposure = name.rsplit("_", 1)
        suffix = "level2_" + observation + "_" + exposure + "D3_"
        url = next(url for url in re.findall(r"download_file '(https://[^']+)'", script) if suffix in url)
        row = options[name]
        rows.append(dict(source=url, band_um=[float(row[key]) * 1e6 for key in ("em_min", "em_max")],
                         reference=[float(row[key]) for key in ("comet_ra", "comet_dec")]))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        urls = [row["source"].replace("https://irsa.ipac.caltech.edu/ibe/data/spherex/",
                                       "https://nasa-irsa-spherex.s3.amazonaws.com/") for row in rows]
        images = list(pool.map(get, urls))
    save_sequence("comet", *CENTER, .48, images, observations=rows)
    sequence = json.loads((ASSETS / "comet.json").read_text())
    sequence["reference_positions"] = [row["reference"] for row in rows]
    write("comet.json", sequence)


if __name__ == "__main__":
    build()
