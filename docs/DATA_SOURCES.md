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

### Pediatric dependency evidence

Dharia et al. (2021) compared CRISPR screens of 82 pediatric cell lines from 13 solid and brain tumor types with 573 adult solid tumor lines. The groups had similar numbers of selective dependencies per line, although the genes involved often differed. This gives CME a reason to examine pediatric models separately when interpreting a dependency profile. [Study, Figures 2 and 4](https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/)

The Embedding view matches the published pediatric screen to CME by exact DepMap model ID. To reproduce the cohort, select rows with `Dependency` equal to `DepMap` in the authors’ pediatric annotation table and take their distinct `DepMap_ID` values. The explorer stores these 82 public identifiers in `open_data/peddep_2021_ids.json`. It reports how many have coordinates in the loaded embedding. Selecting the cohort preserves the axes of CME’s full Chronos PCA. The original study analyzed DepMap 20Q1. [Authors’ pediatric annotation table](https://github.com/ndharia-broad/peddep/blob/a8ad7fb15d6ed0abc1ffae3a8b770efec18c7e3d/figures/cell_line_features/ExtendedDataTable1_peds.txt)

The [complete study bibliography](../open_data/peddep_2021_references.csv) gives the journal and PMC reference numbers, citation and DOI for each work. The journal has 77 references. PMC entries 24 and 27 both correspond to journal entry 24. [Journal reference list](https://www.nature.com/articles/s41588-021-00819-w#references) · [PMC manuscript](https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/) · [Crossref DOI metadata](https://api.crossref.org/works/10.1038/s41588-021-00819-w)

The study used [DepMap 20Q1](https://doi.org/10.6084/m9.figshare.11791698.v3). For the bundled CME coordinates, the [projection script](../scripts/embedding_model.py) applies PCA to Chronos gene effects from DepMap Public 26Q1 and labels the points with model metadata. [DepMap data downloads](https://depmap.org/portal/data_page/?tab=allData) · [Chronos method](https://doi.org/10.1186/s13059-021-02540-7)

## 3. Historical archive (private, local only)

Internal documents are kept in `data/private/` and are never committed.
`scripts/extract_private_text.py` turns them into searchable text locally.
