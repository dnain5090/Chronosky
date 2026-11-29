"""Export held-out statistics from the supplied independent control split."""
import json
from math import sqrt

from scripts.build_examples import EXAMPLES, write
from orbithunter.scoring import csv_groups, score

refit = json.loads((EXAMPLES / "control-refit.json").read_text())
groups = csv_groups(EXAMPLES / "controls_d6.csv", "control_id")
sites = []
for key in refit["test_ids"]:
    cells = groups[key]
    evidence = score(cells, alpha0=refit["alpha0"], beta=refit["beta"])
    if evidence["status"] != "ok":
        raise ValueError(f"Held-out site {key} has unavailable evidence.")
    sites.append({"type": cells[1]["control_type"], "formal": evidence["z4"], "calibrated": evidence["z5"],
                  "estimated_flux": evidence["stationary_ujy"],
                  "extra_sigma": sqrt(max(0, evidence["calibrated_var"] - evidence["formal_var"]))})
write("control-distributions.json", sites)
