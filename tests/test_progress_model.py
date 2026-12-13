"""Characterization tests for the catalog progress model."""
import pytest

pd = pytest.importorskip("pandas")
pytest.importorskip("matplotlib")
import progress_model  # noqa: E402


@pytest.mark.parametrize("value, expected", [
    ("Q3 2024", (2024, 3)),
    ("Q1 2020", (2020, 1)),
    ("2023", (2023, None)),
    ("Q5 2024", (None, None)),
    ("unknown", (None, None)),
    ("", (None, None)),
])
def test_parse_quarter(value, expected):
    assert progress_model.parse_quarter(value) == expected


def catalog_frame():
    return pd.DataFrame({
        "Internal Model ID": ["M1", "M2"],
        "Status in model derivation pipeline": ["Expansion Complete", "Terminated"],
        "DepMap Model ID, if applicable": ["ACH-1", "N/A"],
        "Organ System": ["Thoracic", "Thoracic"],
        "Lineage": ["Lung", "Lung"],
        "Diagnosis": ["NSCLC", "NSCLC"],
        "Rare or Common Cancer Model?": ["Common", "Common"],
        "Pediatric?": ["No", "No"],
        "Culture system": ["Organoid", "Adherent"],
        "Culture media": ["WiT", "RPMI"],
        "Patient tumor tissue or PDX tumor tissue?": ["Patient tumor tissue", "PDX tumor tissue"],
        "Patient sample source": ["Surgery", "Biopsy"],
        "Pass Expansion?": ["Yes", "Yes"],
        "WGS/WES data available?": ["Yes", "No"],
        "RNAseq data available?": ["No", "No"],
        "Handed off to DepMap?": ["Yes", "No"],
        "Accessibility": ["Available at ATCC", ""],
        "Deposited at ATCC?": ["Yes", "No"],
        "Quarter model added to this list": ["Q3 2024", "2023"],
    })


def test_build_stages_and_outcomes():
    out = progress_model.build(catalog_frame())
    first, second = out.iloc[0], out.iloc[1]
    assert first["stage"] == "Distributed"
    assert first["score"] == 1.0
    assert first["outcome"] == "Active"
    assert bool(first["expansion_success"]) is True
    assert first["depmap_id"] == "ACH-1"
    assert first["tissue_source"] == "Patient"
    assert second["depmap_id"] == ""
    assert second["outcome"] == "Terminated"
    assert bool(second["expansion_attempted"]) is True
    # Explicit "Pass Expansion? = Yes" conflicting with Terminated raises the flag.
    assert bool(second["outcome_flag"]) is True
    assert (first["year_added"], first["quarter_added"]) == (2024, 3)


def test_md_renders_a_markdown_table():
    table = pd.DataFrame({"models": [12], "rate": [98.5]}, index=pd.Index(["Lung"], name="lineage"))
    text = progress_model.md(table)
    lines = text.splitlines()
    assert lines[0] == "| lineage | models | rate |"
    assert lines[1] == "|---|---|---|"
    assert lines[2] == "| Lung | 12 | 98.5 |"
