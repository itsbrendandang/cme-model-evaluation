# Cancer Model Evaluation · developer handoff

Start with `python3 scripts/explore.py` and open <http://127.0.0.1:8765>. The explorer opens on patient-derived culture formats. Its bundled aggregates work without Docker, API keys, or raw data.

| To change | Start here |
|---|---|
| Explorer navigation, tables, and heatmaps | [app/index.html](app/index.html), [app/explorer.js](app/explorer.js), [app/explorer.css](app/explorer.css) |
| Files the local server exposes | [scripts/explore.py](scripts/explore.py) |
| Patient culture outcomes | [scripts/progress_model.py](scripts/progress_model.py) builds the local model records. [scripts/culture_outcomes.py](scripts/culture_outcomes.py) aggregates them into [open_data/culture_outcomes.csv](open_data/culture_outcomes.csv). |
| Literature review and storage | [docs/LITERATURE.md](docs/LITERATURE.md) covers the CLI, PostgreSQL, Docker, model providers, and the version 1 JSON export consumed by the UI. |

**How to read the culture view.** The catalog contains 650 verified direct-patient-tissue records. Of those, 553 have a status of expansion complete or terminated. The displayed percentage is expansion complete divided by those two outcomes. A model can have records in multiple formats. Keep the catalog’s adherent, organoid, spheroid, mixed, and suspension labels when comparing lineages.

**Next data task.** To answer which format works from fresh tissue, collect one record per specimen and format attempted, including failures before verification. Record the starting format, later format changes, lineage, and outcome at each stage. Compare formats within lineage and identify specimens tried in multiple formats. The verified catalog alone cannot supply that denominator.

**Verification still open.** Exercise lineage filtering, CSV download, and literature JSON import in a browser. Run one review through Docker, export it from PostgreSQL, and verify a live provider sign-in before release. Keep raw data, private notes, and credentials outside Git.
