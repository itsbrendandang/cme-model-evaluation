"""Characterization tests for the culture-outcomes aggregation (stdlib only)."""
import csv

import pytest

import culture_outcomes

FIELDS = ["model_id", "tissue_source", "lineage", "culture_system",
          "expansion_attempted", "expansion_success", "outcome_flag"]


def write_source(path, rows):
    with path.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)


def read(path):
    with path.open(newline="") as stream:
        return list(csv.reader(stream))


def test_export_aggregates_patient_records(tmp_path):
    source, dest = tmp_path / "in.csv", tmp_path / "out.csv"
    write_source(source, [
        {"model_id": "M1", "tissue_source": "Patient", "lineage": "Lung", "culture_system": "Organoid",
         "expansion_attempted": "True", "expansion_success": "True", "outcome_flag": "False"},
        {"model_id": "M2", "tissue_source": "Patient", "lineage": "Lung", "culture_system": "Organoid",
         "expansion_attempted": "False", "expansion_success": "False", "outcome_flag": "False"},
        {"model_id": "M3", "tissue_source": "PDX", "lineage": "Lung", "culture_system": "Organoid",
         "expansion_attempted": "True", "expansion_success": "True", "outcome_flag": "False"},
    ])
    culture_outcomes.export(source, dest, "2026-12-01")
    rows = read(dest)
    assert rows[0] == ["Lineage", "Format", "Records", "Unique model IDs", "Unresolved",
                       "Complete / known", "Completion", "Outcome flags", "Catalog snapshot"]
    table = {(r[0], r[1]): r for r in rows[1:]}
    # PDX record excluded everywhere; every patient record counted in the rollup.
    top = table[("All lineages", "All formats")]
    assert top[2:] == ["2", "2", "1", "1 / 1", "100.0%", "0", "2026-12-01"]
    assert table[("Lung", "Organoid")][2] == "2"
    # Each patient record appears in all four lineage x format rollups.
    assert len(rows) - 1 == 4


def test_export_handles_unknown_outcomes_and_blanks(tmp_path):
    source, dest = tmp_path / "in.csv", tmp_path / "out.csv"
    write_source(source, [
        {"model_id": "", "tissue_source": "Patient", "lineage": "", "culture_system": "",
         "expansion_attempted": "False", "expansion_success": "False", "outcome_flag": "True"},
    ])
    culture_outcomes.export(source, dest, "snap")
    top = dict(((r[0], r[1]), r) for r in read(dest)[1:])[("All lineages", "All formats")]
    # No attempted outcomes: completion column stays empty, no division by zero.
    assert top[2:] == ["1", "0", "1", "0 / 0", "", "1", "snap"]
    assert ("Unspecified", "Unspecified") in {(r[0], r[1]) for r in read(dest)[1:]}


def test_export_rejects_sources_without_patient_records(tmp_path):
    source, dest = tmp_path / "in.csv", tmp_path / "out.csv"
    write_source(source, [
        {"model_id": "M1", "tissue_source": "PDX", "lineage": "Lung", "culture_system": "Organoid",
         "expansion_attempted": "True", "expansion_success": "True", "outcome_flag": "False"},
    ])
    with pytest.raises(ValueError):
        culture_outcomes.export(source, dest, "snap")
    assert not dest.exists()
