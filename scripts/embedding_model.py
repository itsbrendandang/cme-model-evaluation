#!/usr/bin/env python3
"""Project CRISPR gene dependencies into a 2D PCA embedding for the explorer.

Reads the local DepMap release (data/public/depmap/<release>/) and writes
open_data/embedding.csv: one row per screened model with its first two
principal-component coordinates, lineage and disease annotations from
Model.csv, and whether the model appears in the verified catalog.

Needs numpy. Run with: uv run --with numpy scripts/embedding_model.py
"""
from __future__ import annotations

import csv
import pathlib
import sys

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEPMAP = ROOT / "data" / "public" / "depmap"
CATALOG = ROOT / "data" / "public" / "catalog" / "verified_models.tsv"
OUT = ROOT / "open_data" / "embedding.csv"


def find_release() -> pathlib.Path:
    releases = sorted(d for d in DEPMAP.iterdir() if d.is_dir() and (d / "CRISPRGeneEffect.csv").exists())
    if not releases:
        sys.exit(f"No release with CRISPRGeneEffect.csv under {DEPMAP}")
    return releases[-1]


def load_effects(path: pathlib.Path) -> tuple[list[str], np.ndarray]:
    ids: list[str] = []
    data: list[np.ndarray] = []
    with path.open() as stream:
        stream.readline()  # gene header
        for line in stream:
            model_id, _, values = line.partition(",")
            ids.append(model_id)
            data.append(np.array([float(v) if v and v != "\n" else np.nan
                                  for v in values.rstrip("\n").split(",")]))
    matrix = np.vstack(data)
    # Impute missing effects with the per-gene mean so SVD stays defined.
    means = np.nanmean(matrix, axis=0)
    holes = np.isnan(matrix)
    matrix[holes] = np.take(means, np.nonzero(holes)[1])
    return ids, matrix


def main() -> None:
    release = find_release()
    ids, matrix = load_effects(release / "CRISPRGeneEffect.csv")
    matrix -= matrix.mean(axis=0)
    _, _, vt = np.linalg.svd(matrix, full_matrices=False)
    coords = matrix @ vt[:2].T

    annotations = {}
    with (release / "Model.csv").open() as stream:
        for row in csv.DictReader(stream):
            annotations[row["ModelID"]] = (row.get("CellLineName", ""),
                                           row.get("OncotreeLineage", "") or "Unannotated",
                                           row.get("OncotreePrimaryDisease", ""))
    catalog = set()
    if CATALOG.exists():
        with CATALOG.open() as stream:
            for row in csv.DictReader(stream, delimiter="\t"):
                value = row.get("DepMap Model ID, if applicable", "").strip()
                if value:
                    catalog.add(value)

    with OUT.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["model_id", "cell_line", "lineage", "disease", "in_catalog", "x", "y"])
        for model_id, (x, y) in zip(ids, coords):
            name, lineage, disease = annotations.get(model_id, ("", "Unannotated", ""))
            writer.writerow([model_id, name, lineage, disease,
                             "yes" if model_id in catalog else "no",
                             f"{x:.3f}", f"{y:.3f}"])
    print(f"{release.name}: wrote {len(ids)} models ({len(catalog & set(ids))} in catalog) to {OUT}")


if __name__ == "__main__":
    main()
