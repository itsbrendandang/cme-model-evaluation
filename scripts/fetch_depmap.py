#!/usr/bin/env python3
"""Download DepMap public release files needed to join catalog models to DepMap.

Uses the DepMap portal download API (https://depmap.org/portal/download/api/downloads),
which returns a CSV of every file in every release with signed URLs.

By default fetches the small annotation file (Model.csv) from the latest
"DepMap Public" release. Pass extra file names to pull more, e.g.:

  python scripts/fetch_depmap.py CRISPRGeneEffect.csv OmicsSomaticMutations.csv

Large matrices (CRISPR, expression) are hundreds of MB; they land in
data/public/depmap/ which is git-ignored.
"""
from __future__ import annotations

import csv
import io
import pathlib
import sys
import tempfile
import urllib.request

API = "https://depmap.org/portal/download/api/downloads"
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "public" / "depmap"
DEFAULT = ["Model.csv"]


def main(names: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(API, timeout=120) as r:
        body = r.read().decode("utf-8", errors="replace")
    if body.lstrip().lower().startswith("<!doctype html"):
        sys.exit(
            "DepMap returned a Cloudflare verification page, so scripted download is blocked.\n"
            "Download manually from https://depmap.org/portal/data_page/?tab=allData\n"
            f"(release 'DepMap Public <latest>', e.g. Model.csv) into {OUT}"
        )
    listing = list(csv.DictReader(io.StringIO(body)))
    public = [row for row in listing if row.get("release", "").startswith("DepMap Public")]
    if not public:
        sys.exit("no 'DepMap Public' releases in download listing; API format may have changed")
    # Listing is newest-first; keep the first release name we see.
    latest = public[0]["release"]
    print(f"latest release: {latest}")
    available = {r["filename"]: r["url"] for r in public if r["release"] == latest}
    missing = [name for name in names if name not in available or pathlib.Path(name).name != name]
    if missing:
        sys.exit(f"Missing or invalid files for {latest}: {missing}")
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        stage = pathlib.Path(temp)
        for name in dict.fromkeys(names):
            dest = stage / name
            urllib.request.urlretrieve(available[name], dest)
            with dest.open("rb") as stream:
                prefix = stream.read(512).lstrip().lower()
            if not prefix or prefix.startswith((b"<html", b"<!doctype")):
                sys.exit(f"Invalid download for {name}")
        (stage / "RELEASE.txt").write_text(latest + "\n")
        for name in dict.fromkeys(names):
            (stage / name).replace(OUT / name)
        (stage / "RELEASE.txt").replace(OUT / "RELEASE.txt")


if __name__ == "__main__":
    main(sys.argv[1:] or DEFAULT)
