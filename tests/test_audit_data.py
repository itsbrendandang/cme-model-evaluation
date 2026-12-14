import json

from build_audit import DATA, build_audit


def test_served_snapshot_rebuilds_from_public_inputs():
    exported = json.loads((DATA / "audit.json").read_text())
    assert build_audit() == exported


def test_whole_historical_cohort_retained_with_distinct_coverage_states():
    audit = build_audit()
    models = audit["models"]
    assert [m["id"] for m in models] == json.loads((DATA / "peddep_2021_ids.json").read_text())
    assert len({m["id"] for m in models}) == 82
    assert sum(m["mapped"] for m in models) == 79
    assert {m["screening"] for m in models} == {"measured"}
    archived = [m for m in models if not m["mapped"]]
    assert {m["name"] for m in archived} == {"TTC642", "R262", "RH18DM"}
    assert all(m["annotationRelease"] == "20Q1" and m["catalogMatch"] is None for m in archived)
    assert all(m["studyUrl"] == audit["sources"]["study"]["url"] for m in models)


def test_catalog_matching_and_repository_listing_are_independent():
    audit = build_audit()
    listed = [m for m in audit["models"] if m["availability"] == "listed"]
    assert len(listed) == 1
    assert listed[0]["id"] == "ACH-000424"
    assert listed[0]["repositoryUrl"] == audit["sources"]["repository"]["url"]
    assert listed[0]["catalogMatch"] is False
    for model in audit["models"]:
        if model["id"] != "ACH-000424":
            assert model["availability"] == "unknown"
            assert model["repositoryChecked"] is None


def test_growth_summary_keeps_catalog_denominator():
    audit = build_audit()
    assert audit["culture"] == {
        "records": 650, "uniqueModels": 486, "complete": 462,
        "known": 553, "unresolved": 97, "snapshot": "July 28, 2026",
    }
    assert all(model["growth"] == "unknown" for model in audit["models"])
