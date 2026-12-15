# Cancer Model Evaluation · developer handoff

Start with `python3 scripts/explore.py` and open <http://127.0.0.1:8765>. Select Culture & Timelines to inspect milestones and patient-derived culture formats. Its bundled aggregates work without Docker, API keys, or raw data.

| To change | Start here |
|---|---|
| Explorer navigation, tables, and heatmaps | [app/index.html](app/index.html), [workbench.js](app/core/workbench.js), [workbench.css](app/core/workbench.css) |
| Files the local server exposes | [scripts/explore.py](scripts/explore.py) |
| Model embedding view | [scripts/embedding_model.py](scripts/embedding_model.py) projects CRISPRGeneEffect into [open_data/embedding.csv](open_data/embedding.csv) (needs numpy + the local DepMap release); [the embedding view](app/prototypes/p4_discovery_studio/features/dependency_umap_view.js) draws it. |
| Patient culture outcomes | [scripts/progress_model.py](scripts/progress_model.py) builds the local model records. [scripts/culture_outcomes.py](scripts/culture_outcomes.py) aggregates them into [open_data/culture_outcomes.csv](open_data/culture_outcomes.csv). |
| Literature review and storage | [docs/LITERATURE.md](docs/LITERATURE.md) covers the CLI, PostgreSQL, Docker, model providers, and the version 1 JSON export consumed by the UI. |

**How to read the culture view.** The catalog contains 650 verified direct-patient-tissue records. Of those, 553 have a status of expansion complete or terminated. The displayed percentage is expansion complete divided by those two outcomes. A model can have records in multiple formats. Keep the catalog’s adherent, organoid, spheroid, mixed, and suspension labels when comparing lineages.

**Next data task.** To answer which format works from fresh tissue, collect one record per specimen and format attempted, including failures before verification. Record the starting format, later format changes, lineage, and outcome at each stage. Compare formats within lineage and identify specimens tried in multiple formats. The verified catalog alone cannot supply that denominator.

**Refresh the demo.** Run the progress, metastasis and screening scripts with their local inputs, then `python3 scripts/preview.py explorer.html`. The latter reads only public explorer assets. Screening and metastasis use the catalog row index within a snapshot because model IDs repeat. Preserve the snapshot when joining results. The culture table counts terminal statuses. One organoid record has an explicit negative expansion field alongside a nonterminal status and stays unresolved pending adjudication.

**Verification still open.** Check layout and downloads in a real browser. Run one review through Docker, export it from PostgreSQL, and verify a live provider sign-in before release. Keep raw data, private notes, and credentials outside Git.

## Release checks

- Open the offline bundle and check the default totals (650 records, 486 IDs, 553 known outcomes and 97 unresolved). Switch to Esophagus, verify the low-count labels, and export the CSV.
- Confirm one prediction per catalog row and drug ID. The July 2026 snapshot contains 765 rows and 295 drugs, giving 225,675 predictions. Rebuild older exports before analysis.
- Run one review with the Compose worker, interrupt after a saved paper and resume via the printed UUID. Export it and check the literature view, including the source link and the saved decision JSON.
- Input checksums for the screening snapshot are in config/screening_checksums.json. If a mutable upstream download changes, compare its release and schema before refreshing the checksum and derived outputs.
