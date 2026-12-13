"""Aggregate verified records, preserving repeated formats and unresolved outcomes."""
import argparse
from collections import defaultdict
import csv
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]


def export(source, destination, snapshot):
    groups = defaultdict(list)
    with source.open(newline="") as stream:
        for row in csv.DictReader(stream):
            if row["tissue_source"] == "Patient":
                for lineage in ("All lineages", row["lineage"] or "Unspecified"):
                    for fmt in ("All formats", row["culture_system"] or "Unspecified"):
                        groups[lineage, fmt].append(row)
    if not groups:
        raise ValueError("No verified patient tissue records")
    with NamedTemporaryFile(mode="w", dir=destination.parent, newline="", delete=False) as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["Lineage", "Format", "Records", "Unique model IDs", "Unresolved",
                         "Complete / known", "Completion", "Outcome flags", "Catalog snapshot"])
        for (lineage, fmt), records in sorted(groups.items()):
            known = sum(r["expansion_attempted"] == "True" for r in records)
            passed = sum(r["expansion_success"] == "True" for r in records)
            flags = sum(r["outcome_flag"] == "True" for r in records)
            models = {r["model_id"] for r in records if r["model_id"]}
            writer.writerow([lineage, fmt, len(records), len(models), len(records) - known,
                             f"{passed} / {known}", f"{100 * passed / known:.1f}%" if known else "",
                             flags, snapshot])
    Path(out.name).replace(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=ROOT / "data/derived/model_progress.csv")
    parser.add_argument("--snapshot", default="Unknown")
    args = parser.parse_args()
    export(args.input, ROOT / "open_data/culture_outcomes.csv", args.snapshot)
