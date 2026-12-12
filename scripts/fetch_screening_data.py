#!/usr/bin/env python3
"""Download public drug-screening training data.

- GDSC2 fitted dose response (Sanger, release 8.5): LN_IC50 and AUC per cell line x drug
- GDSC screened compounds: targets and pathways
- Cell Model Passports model list: cancer type, MSI, DepMap (ACH-) IDs
- Cell Model Passports mutation summary: driver mutations per model

All saved under data/public/ (git-ignored). Sanger data are CC BY 4.0 / per site terms.
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import tempfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent / "data" / "public"
FILES = {
    "gdsc/GDSC2_fitted_dose_response.xlsx":
        "https://cog.sanger.ac.uk/cancerrxgene/GDSC_release8.5/GDSC2_fitted_dose_response_27Oct23.xlsx",
    "gdsc/compounds.csv":
        "https://cog.sanger.ac.uk/cancerrxgene/GDSC_release8.5/screened_compounds_rel_8.5.csv",
    "cmp/model_list.csv.gz": "https://cog.sanger.ac.uk/cmp/download/model_list_latest.csv.gz",
    "cmp/mutations_summary.csv.gz": "https://cog.sanger.ac.uk/cmp/download/mutations_summary_latest.csv.gz",
}


def main() -> None:
    manifest = ROOT.parents[1] / "config/screening_checksums.json"
    expected = json.loads(manifest.read_text())
    for rel, url in FILES.items():
        dest = ROOT / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == expected[rel]:
            print(f"verified {rel}")
            continue
        with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
            candidate = pathlib.Path(tmp) / dest.name
            urllib.request.urlretrieve(url, candidate)
            if hashlib.sha256(candidate.read_bytes()).hexdigest() != expected[rel]:
                raise ValueError(f"Unexpected checksum for {rel}. Review the new source release before updating the manifest.")
            candidate.replace(dest)


if __name__ == "__main__":
    main()
