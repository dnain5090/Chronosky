"""Generate attributed, north-up examples using the same WCS adapter as the API."""
import csv
import io
import json
import os
from functools import partial
from pathlib import Path

import numpy as np
from PIL import Image

from app import archive, ROOT
from server.demo import synthetic_search

ASSETS = ROOT / "dist/assets"
EXAMPLES = ROOT / "engine/examples"


def write(name, obj):
    (ASSETS / name).write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False))


def save_sequence(key, ra, dec, size, inputs, result=None, observations=None):
    aligned, wcs, low, high = archive.align(inputs, ra, dec, size, pixels=240)
    frames = []
    widths = [float(np.percentile(np.abs(data[np.isfinite(data)]), 99.8)) for data, _ in aligned
              if np.isfinite(data).any()]
    for i, (data, meta) in enumerate(aligned, 1):
        image, mask = f"{key}-{i}.png", f"{key}-{i}-mask.png"
        (ASSETS / image).write_bytes(archive.png(data, low, high))
        (ASSETS / mask).write_bytes(archive.png((~np.isfinite(data)).astype(float), 0, 1, palette="gray", stretch="linear"))
        frame = dict(image=f"/assets/{image}", mask=f"/assets/{mask}", **meta)
        if key == "practice":
            linear = f"{key}-{i}-linear.png"
            (ASSETS / linear).write_bytes(archive.png(data, low, high, stretch="linear"))
            residual = data - aligned[0][0]
            good = np.isfinite(residual)
            factor = max(widths) or 1
            normalized = np.clip(np.nan_to_num(residual) / factor, -1, 1)
            positive = np.clip(normalized, 0, 1)
            negative = np.clip(-normalized, 0, 1)
            colors = np.dstack([18 + 227 * positive, 19 + 94 * (positive + negative),
                                41 + 200 * negative, good * 255]).astype("uint8")
            buffer = io.BytesIO()
            Image.fromarray(colors[::-1]).save(buffer, format="PNG", optimize=True)
            difference = f"{key}-{i}-difference.png"
            (ASSETS / difference).write_bytes(buffer.getvalue())
            frame.update(linear=f"/assets/{linear}", difference=f"/assets/{difference}")
        if observations:
            frame["source"] = observations[i - 1]["source"]
            frame["band_um"] = observations[i - 1]["band_um"]
        frames.append(frame)
    if key == "practice":
        name, kind, source, note = ("Practice field", "synthetic", "OrbitHunter software regression",
                                    "Computer-generated images with three planted movers.")
    elif key == "vesta":
        name, kind, source, note = ("Vesta", "reference", "NASA / IPAC IRSA · SPHEREx DR1",
                                    "The overlay follows the supplied positions of a known asteroid.")
    elif key == "orion":
        name, kind, source, note = ("Orion Nebula", "archive", "NASA / IPAC IRSA · SPHEREx DR1",
                                    "Aligned D3 exposures of Orion. The local wavelength can vary between visits.")
    else:
        name, kind, source, note = ("Comet 3I/ATLAS", "reference", "NASA / IPAC IRSA · SPHEREx QR2",
                                    "D3 visual sequence. D6 verification is unavailable.")
    sequence = dict(id=key, title=name, ra=ra, dec=dec, size=size, frames=frames, kind=kind,
                    alignment="Common ICRS tangent plane and shared intensity stretch",
                    wcs=dict(wcs.to_header()), source=source, note=note)
    if key == "practice" and result["candidates"]:
        sequence["reference_positions"] = result["candidates"][0]["positions_deg"]
    if key == "vesta":
        entry = json.loads((EXAMPLES / "vesta-reference.json").read_text())
        sequence["reference_positions"] = entry[0]["positions_deg"] if isinstance(entry, list) else entry["positions_deg"]
    write(key + ".json", sequence)


def select_rows(local_csv, title):
    with Path(local_csv).open() as source:
        rows = [found for row in csv.DictReader(source) if (found := archive.read_observation(row))]
    if title == "vesta":
        visits = {"2025W32_1A_0105_1", "2025W32_1A_0225_1", "2025W32_1A_0347_1"}
        return sorted([row for row in rows if row["id"] in visits and row["detector"] == 3],
                      key=lambda row: row["mjd"])
    choices = {}
    for row in sorted(rows, key=lambda row: row["mjd"]):
        if row["detector"] == 3:
            choices.setdefault(int(row["mjd"]), row)
    return list(choices.values())[:6]


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=3) as pool:
        practice = pool.submit(synthetic_search, partial(save_sequence, "practice", 223.0, -12.0, 0.305))
        tasks = []
        for key, ra, dec, size in (("vesta", 223.025, -11.992, 0.44), ("orion", 83.822, -5.391, 0.31)):
            rows = select_rows(os.environ["ORBITHUNTER_" + key.upper() + "_CSV"], key)
            assert len(rows) >= 3, (key, rows)

            def make(key, ra, dec, size, rows):
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=3) as fetch:
                    inputs = list(fetch.map(lambda row: archive.cutout(row["product"], ra, dec, size * 1.20), rows))
                return save_sequence(key, ra, dec, size, inputs, observations=rows)

            tasks.append(pool.submit(make, key, ra, dec, size, rows))
        write("practice-results.json", practice.result())
        for task in tasks:
            task.result()

    from orbithunter.scoring import csv_groups, score
    groups = csv_groups(EXAMPLES / "vesta_9cell_d6.csv", "position_id")
    def audit_cell(cell):
        if cell is None:
            return {"reason": "No usable measurement was recorded."}
        weight = float(cell["usable_weight_frac"])
        if cell.get("reason") or not .7 <= weight <= 1:
            return {"reason": cell.get("reason") or "Insufficient usable pixels.",
                    "usable_weight_frac": weight}
        return cell

    audit = {}
    for i, position in enumerate("ABC"):
        audit[position] = dict(cells=[audit_cell(cell) for cell in groups[position]],
                               contrast=score(groups[position], i))
    write("vesta-audit.json", audit)
    write("control-refit.json", json.loads((EXAMPLES / "control-refit.json").read_text()))
    (ASSETS / "controls.csv").write_bytes((EXAMPLES / "controls_d6.csv").read_bytes())
