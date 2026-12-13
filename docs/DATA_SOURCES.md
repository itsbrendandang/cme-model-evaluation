# Data sources

## 1. Verified model catalog (public)

Fetched by `scripts/fetch_catalog.py`; source URLs live in `.env`. Saved to
`data/public/catalog/` with neutral names and normalized headers.

| File | Notes |
|---|---|
| `verified_models.tsv` | 765 models, 31 columns: Internal Model ID, DepMap Model ID (675 filled), Published Model Name, Organ System, Lineage, Diagnosis (+subtype), Rare/Common, Pediatric, Verification method, Culture system, Flask Conditions, Culture media, Status in pipeline, Pass Expansion, PDX vs patient tissue, HCMI, ATCC, Accessibility, Sample site, Sex, Age, Race/Ethnicity, Treatment History, WGS/WES & RNA-seq availability, Handed off to DepMap, Quarter added |
| `media_recipes.csv` | Media SOP index (CELL300 WASH, CELL301 AR5, …), versions, Google Doc links |
| `publications.tsv` | Publications using the models |
| `sops/CELL101 …` | Adherent model thaw, propagation, cryopreservation (V1.3) |
| `sops/CELL103 …` | Organoid model thaw, propagation, cryopreservation (V1.4) |
| `sops/SOP_CryoQ.pdf` | CryoQ |

Open item: the recipe bodies are in the linked Google Docs, not in the CSV.

## 2. DepMap portal (public)

The download API is behind a Cloudflare check, so scripted download fails. Download
by hand from https://depmap.org/portal/data_page/?tab=allData (latest "DepMap Public"
release) into `data/public/depmap/`:

- `Model.csv`: annotations; join on `ModelID` = catalog "DepMap Model ID"
- `CRISPRGeneEffect.csv`: Chronos gene effect
- `OmicsExpressionProteinCodingGenesTPMLogp1.csv`: expression
- `OmicsSomaticMutations.csv`: mutations
- PRISM drug sensitivity, if needed

CC BY 4.0; cite the release.

### DepMap mapping guide

From the DepMap release documentation: how each data file joins back to
`Model.csv`, which holds the lineage and cell line/patient metadata.

| Data files | Mapping file | Notes |
|---|---|---|
| CRISPR files indexed by Model ID (`ACH-xxxxxx`) | `CRISPRScreenMap.csv` | Identifies which Screen IDs are collapsed to represent each Model in files indexed by Model ID |
| CRISPR files indexed by Screen ID (`SC-xxxxx…`) | `ScreenSequenceMap.csv` | |
| Omics data files | `OmicsProfile.csv` | See note below |
| PRISM (`Viability_matrix.csv`) | `Model_annotations.csv` | |

All four mapping files resolve to `ModelID` in `Model.csv`.

Omics note: to identify which sequencing output represents each Model, filter by
`IsDefaultEntryForModel == Yes`; for each ModelCondition, filter by
`IsDefaultEntryForMC == Yes`. The complete set of omics metadata and ID mappings
is in `OmicsProfiles.csv`.

## 3. Historical archive (private, local only)

Internal documents are kept in `data/private/` and are never committed.
`scripts/extract_private_text.py` turns them into searchable text locally.
