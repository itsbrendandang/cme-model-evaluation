"""Freeze the pipeline-to-UI contract.

app/explorer.js reads these CSVs by column position. Renaming, reordering,
or removing a column here breaks the explorer silently. Update
docs/CONTRACTS.md and the explorer together with any change.
"""
import csv
from pathlib import Path

import explore

ROOT = Path(__file__).resolve().parents[1]

FROZEN_HEADERS = {
    "/formats.csv": ["Lineage", "Format", "Records", "Unique model IDs", "Unresolved",
                     "Complete / known", "Completion", "Outcome flags", "Catalog snapshot"],
    "/metastasis.csv": ["cancer type", "brain", "lung", "liver", "bone", "kidney", "all5",
                        "brain %met", "lung %met", "liver %met", "bone %met", "kidney %met",
                        "all5 %met", "n_lines"],
    "/embedding.csv": ["model_id", "cell_line", "lineage", "disease", "in_catalog", "x", "y"],
}

# These matrices have data-driven columns; only their row-label column is frozen.
FROZEN_FIRST_COLUMN = {"/screening.csv": "Cancer type", "/media.csv": "medium"}


def header(url):
    file, _ = explore.ASSETS[url]
    with (ROOT / file).open(newline="") as stream:
        return next(csv.reader(stream))


def test_every_served_asset_exists():
    for url, (file, _) in explore.ASSETS.items():
        assert (ROOT / file).is_file(), f"{url} -> {file} is missing"


def test_frozen_headers_match():
    for url, expected in FROZEN_HEADERS.items():
        assert header(url) == expected, f"{url} header changed; update explorer + CONTRACTS.md"


def test_matrix_label_columns_match():
    for url, first in FROZEN_FIRST_COLUMN.items():
        columns = header(url)
        assert columns[0] == first, f"{url} first column changed"
        assert len(columns) > 1


def test_served_csvs_are_rectangular():
    for url, (file, kind) in explore.ASSETS.items():
        if kind != "text/csv":
            continue
        with (ROOT / file).open(newline="") as stream:
            widths = {len(row) for row in csv.reader(stream)}
        assert len(widths) == 1, f"{url} has uneven rows"
