# Cancer Model Evaluation

Open tools and data for understanding how patient-derived cancer models are made,
what they're grown in, and which drugs they respond to, so patients and families
researching a rare cancer can get the same insight that drug companies get first.

**Live demo:** <https://itsbrendandang.github.io/cme-model-evaluation/> (the explorer, rebuilt from `main` on every push).

See [THESIS.md](THESIS.md) for why, and [ROADMAP.md](ROADMAP.md) for what's next.

## What's here

| | What it answers | Report |
|---|---|---|
| **Progress model** | How far each of 765 verified patient-derived models got: verified → expanded → characterized → DepMap → publicly available | [docs/PROGRESS.md](docs/PROGRESS.md) |
| **Media composition** | What each of 24 culture media contains, at what concentration, and how models grown in it fared | [docs/MEDIA.md](docs/MEDIA.md), [open_data/](open_data/) |
| **Metastasis model** | Which organs (brain, lung, liver, bone, kidney) each cancer type tends to colonise, from 486 lines in MetMap 500 | [docs/METASTASIS.md](docs/METASTASIS.md) |
| **Drug screening model** | Predicted sensitivity of each model to 295 drugs, trained on 969 screened cell lines | [docs/SCREENING.md](docs/SCREENING.md) |

Headline numbers:
- 765 verified models, 344 from rare cancers and 156 pediatric. 462 (60%) are not yet
  available from a public repository.
- 83% of models that reach an expansion attempt succeed, ranging from 96% (GI) to 6%
  (neuroendocrine).
- The drug model ranks unseen cell lines with median Spearman 0.43 across 295 drugs, and
  recovers known biomarkers (BRAF for MEK/BRAF inhibitors, PTEN/PIK3CA for AKT, TP53 for MDM2).

## Layout

```
open_data/          committed open tables (media composition, presence matrix)
config/             mappings (catalog diagnosis -> screening cancer type)
docs/               generated reports + charts
scripts/
  fetch_catalog.py          verified model catalog, media recipes, SOPs (needs .env)
  fetch_screening_data.py   GDSC2 drug response + Cell Model Passports
  fetch_depmap.py           DepMap (manual download; portal blocks scripts)
  extract_private_text.py   local-only document indexing
  progress_model.py         -> docs/PROGRESS.md
  media_composition.py      -> docs/MEDIA.md, open_data/
  screening_model.py        -> docs/SCREENING.md
  metastasis_model.py       -> docs/METASTASIS.md (needs data/public/metmap/)
data/               git-ignored: raw downloads, private notes, per-model outputs
```

## Literature review backend

Search Europe PMC for evidence about a cell model and target, optionally extract findings with local Ollama, and export a versioned JSON report from PostgreSQL. See [Docker setup and CLI](docs/LITERATURE.md).

## Run it

Full fresh-machine guide, DepMap download and data checks: [docs/SETUP.md](docs/SETUP.md).
For the literature backend, bootstrap local secrets and storage with `python3 scripts/init_storage.py`.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt    # or: pip install -r requirements.lock.txt (pinned)
brew install poppler               # Linux: sudo apt-get install poppler-utils
cp .env.example .env               # fill in catalog source URLs

python scripts/fetch_catalog.py
python scripts/fetch_screening_data.py
python scripts/progress_model.py
# Supply recipe PDFs as data/public/catalog/media_pdfs/<SOP>_<medium>.pdf first.
python scripts/media_composition.py
python scripts/screening_model.py
python scripts/metastasis_model.py   # after placing the MetMap table
```

## Not medical advice

This is a research tool. Predictions come from cell lines, not patients. Treatment
decisions belong with an oncologist; the goal is to help people bring better
questions and evidence to that conversation.

## Data and licenses

Code: MIT. GDSC and Cell Model Passports (Wellcome Sanger Institute) and DepMap are
used under their published terms; cite them when you use the outputs. Only aggregate
results and public-source tables are committed.

`open_data/hra_organs_3d.json` is simplified from the HuBMAP Human Reference Atlas 3D reference organs
(CC BY 4.0); the explorer shows that attribution beside the 3D organ map.

## Model audit and trajectories

Run `python3 scripts/explore.py` and open <http://127.0.0.1:8765>. The dashboard starts with the 82-model pediatric study cohort. Search by model name, DepMap ID or disease, inspect the evidence, record a review and export the filtered roster. The growth summary below the roster describes a separate verified culture catalog. A repository listing records a documented source and date; current stock needs a fresh check.

Choose **Trajectories** to record and verify dated milestones for a model or attempt. Each event has a source and identifies what the date represents. The fictional example illustrates lab, workflow and publication dates. A timeline stays in tab memory until you export it as JSON. Open that file to resume a review. The timeline is descriptive.

Generate a portable offline app with `python3 scripts/preview.py explorer.html`. Rebuild the public cohort with `python3 scripts/build_audit.py`.

## Local data explorer

See the [developer handoff](HANDOFF.md) for entry points, outcome definitions, and the next data task.

Run `python3 scripts/explore.py` and open <http://127.0.0.1:8765>. For a standalone
copy run `python3 scripts/preview.py explorer.html`. Both use the public aggregates
under `open_data/`. The progress, metastasis and screening scripts regenerate
the corresponding CSVs alongside their reports. The media analysis needs recipe
PDFs in addition to the catalog index. The bundled explorer needs no raw inputs.

Choose a lineage in Culture outcomes. In Drug screening, switch between the
predicted heatmap and its data table or open a local catalog_virtual_screen.csv.
Large exports are parsed in a browser worker. In Literature, load the fictional
example or a version 1 JSON export, review the cited passages and save decisions
to a new JSON file. Imported files stay in the browser.
