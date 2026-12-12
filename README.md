# Cancer Model Evaluation

Open tools and data for understanding how patient-derived cancer models are made,
what they're grown in, and which drugs they respond to, so patients and families
researching a rare cancer can get the same insight that drug companies get first.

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

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
brew install poppler
cp .env.example .env               # fill in catalog source URLs

python scripts/fetch_catalog.py
python scripts/fetch_screening_data.py
python scripts/progress_model.py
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

## Local data explorer

See the [developer handoff](HANDOFF.md) for entry points, outcome definitions, and the next data task.

Run `python3 scripts/explore.py` and open <http://127.0.0.1:8765>. The browser
can switch between the measured MetMap heatmap and its full table, download
the published values, and explore the open media matrix. The drug screening
view shows the published figure. To browse model-level predictions, open a
local `catalog_virtual_screen.csv` in the screening view. The literature view
accepts a version 1 review JSON export. Files selected in the browser stay in
that tab.
