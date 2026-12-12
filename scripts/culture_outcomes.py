"""Export aggregate expansion outcomes for records sourced from patient tissue."""
from collections import defaultdict
import csv
from pathlib import Path
import argparse

ROOT = Path(__file__).resolve().parents[1]


def export(source, destination):
    counts = defaultdict(lambda: [0, 0, 0])
    with source.open(newline="") as stream:
        for row in csv.DictReader(stream):
            if row["tissue_source"] != "Patient":
                continue
            for group in ("All lineages", row["lineage"] or "Unspecified"):
                values = counts[group, row["culture_system"] or "Unspecified"]
                values[0] += 1
                values[1] += int(row["expansion_attempted"] == "True")
                values[2] += int(row["expansion_success"] == "True")
    with destination.open("w", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(["Lineage", "Culture format", "Verified records", "Known outcomes", "Expansion complete", "Complete (%)"])
        for (group, culture), (total, known, complete) in sorted(counts.items()):
            writer.writerow([group, culture, total, known, complete, round(100 * complete / known, 1) if known else ""])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=ROOT / "data/derived/model_progress.csv")
    args = parser.parse_args()
    export(args.input, ROOT / "open_data/culture_outcomes.csv")
