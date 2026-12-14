"""Build open_data/audit.json from the committed public evidence.

Run python3 scripts/build_audit.py from any directory. Builds are offline.
The annotation table pinned below supplies historical labels for three study
models absent from the 26Q1 embedding. Extract the stripped_cell_line_name,
Type_for_Manuscript and lineage columns for these exact DepMap_IDs.
"""
import csv
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "open_data"
STUDY = "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/"
ANNOTATIONS = (
    "https://github.com/ndharia-broad/peddep/blob/"
    "a8ad7fb15d6ed0abc1ffae3a8b770efec18c7e3d/"
    "figures/cell_line_features/ExtendedDataTable1_peds.txt"
)
BUNDLED = "https://github.com/itsbrendandang/cme-model-evaluation/blob/2edcdb5/open_data"
TC71_LISTING = "https://webshop.dsmz.de/en/human-animal-cell-lines/TC-71.html"
TC71_IDENTITY = "https://www.cellosaurus.org/CVCL_2213"
SNAPSHOT = "2026-12-13"

# Name, manuscript tumor type and lineage from the authors' 20Q1 annotation.
ARCHIVAL_LABELS = {
    "ACH-001173": ("R262", "Medulloblastoma", "Central nervous system"),
    "ACH-001212": ("TTC642", "Rhabdoid", "Soft tissue"),
    "ACH-001790": ("RH18DM", "Rhabdomyosarcoma", "Soft tissue"),
}

SOURCES = {
    "study": {
        "label": "Dharia et al. · pediatric CRISPR screen",
        "url": STUDY,
        "scope": "Genome-scale CRISPR screens in 82 cell lines across 13 pediatric tumor types.",
    },
    "cohort": {
        "label": "Published cohort annotations · 20Q1",
        "url": ANNOTATIONS,
        "scope": "Distinct DepMap_ID values in the authors’ pediatric table with Dependency = DepMap.",
    },
    "embedding": {
        "label": "CME model embedding · DepMap 26Q1",
        "url": f"{BUNDLED}/embedding.csv",
        "scope": "Exact model-ID matches in the bundled 26Q1 projection and its catalog match flag.",
    },
    "culture": {
        "label": "Verified direct-patient culture outcomes",
        "url": f"{BUNDLED}/culture_outcomes.csv",
        "scope": "All lineages and formats across the verified direct-patient catalog. These aggregate records have no individual study-model assignments.",
    },
    "repository": {
        "label": "DSMZ catalog · TC-71 (ACC 516)",
        "url": TC71_LISTING,
        "scope": "Repository listing checked on 2026-12-13. Current stock and delivery time are unverified.",
    },
    "identity": {
        "label": "Cellosaurus · TC-71 (CVCL_2213)",
        "url": TC71_IDENTITY,
        "scope": "Public identity cross-reference for TC-71, DepMap ACH-000424, and DSMZ ACC 516.",
    },
}


def build_audit(data_dir=DATA):
    roster = json.loads((data_dir / "peddep_2021_ids.json").read_text())
    if len(roster) != 82 or len(set(roster)) != len(roster):
        raise ValueError("The published study roster must contain 82 distinct IDs.")

    with (data_dir / "embedding.csv").open(newline="") as stream:
        embedding = {}
        for row in csv.DictReader(stream):
            model_id = row["model_id"]
            if model_id in embedding or row["in_catalog"] not in {"yes", "no"}:
                raise ValueError(f"Invalid model record in the embedding: {model_id}")
            embedding[model_id] = row

    models = []
    for model_id in roster:
        row = embedding.get(model_id)
        if row is None:
            name, disease, lineage = ARCHIVAL_LABELS[model_id]
            catalog_match = None
        else:
            name, disease, lineage = row["cell_line"], row["disease"], row["lineage"]
            catalog_match = row["in_catalog"] == "yes"
        listed = model_id == "ACH-000424"
        models.append({
            "id": model_id,
            "name": name,
            "disease": disease,
            "lineage": lineage,
            "annotationRelease": "26Q1" if row else "20Q1",
            "mapped": row is not None,
            "catalogMatch": catalog_match,
            "availability": "listed" if listed else "unknown",
            "repository": "DSMZ ACC 516" if listed else None,
            "repositoryUrl": TC71_LISTING if listed else None,
            "repositoryChecked": SNAPSHOT if listed else None,
            "growth": "unknown",
            "screening": "measured",
            "studyUrl": STUDY,
        })

    with (data_dir / "culture_outcomes.csv").open(newline="") as stream:
        total, = (row for row in csv.DictReader(stream)
                  if row["Lineage"] == "All lineages" and row["Format"] == "All formats")
    complete, known = map(int, total["Complete / known"].split("/"))
    culture = {
        "records": int(total["Records"]),
        "uniqueModels": int(total["Unique model IDs"]),
        "complete": complete,
        "known": known,
        "unresolved": int(total["Unresolved"]),
        "snapshot": total["Catalog snapshot"],
    }
    if complete > known or known + culture["unresolved"] != culture["records"]:
        raise ValueError("Culture outcomes do not reconcile with the source record count.")
    return {
        "snapshot": SNAPSHOT,
        "sources": SOURCES,
        "models": models,
        "culture": culture,
    }


if __name__ == "__main__":
    (DATA / "audit.json").write_text(json.dumps(build_audit(), ensure_ascii=False, indent=2) + "\n")
