# Setup

Fresh-machine guide. The explorer runs on committed `open_data/` alone; everything
else here regenerates those tables from raw inputs. `make` targets mirror each step
(see [Makefile](../Makefile)).

## 1. Clone and Python

Python 3.12 or newer (`requires-python` in [pyproject.toml](../pyproject.toml)).

```bash
git clone https://github.com/itsbrendandang/cme-model-evaluation.git
cd cme-model-evaluation

python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt        # or requirements.lock.txt (pinned, includes backend deps)
# uv alternative: uv venv --python 3.12 && uv pip install -r requirements.txt
```

`requirements-dev.txt` adds pytest; `requirements-backend.txt` adds the PostgreSQL
and JWT packages used by the literature backend.

## 2. System tools

poppler (`pdftotext`) is used by media_composition.py and extract_private_text.py.

```bash
brew install poppler                   # macOS
sudo apt-get install poppler-utils     # Debian/Ubuntu
```

## 3. Environment

```bash
cp .env.example .env                   # git-ignored
```

| Variable | Used by | Meaning |
|---|---|---|
| `CATALOG_BASE_URL` | fetch_catalog.py | Base URL of the verified model catalog site |
| `CATALOG_INDEX_PATH` | fetch_catalog.py | Path, relative to the base URL, of the catalog index |
| `CATALOG_SOP_PATHS` | fetch_catalog.py | Optional `\|`-separated SOP PDF paths relative to the base URL |

Ask a maintainer for the values. `docker compose` also reads `.env` for `CME_UID`, `CME_GID` and `CME_DATA_DIR` in `compose.yaml`.

## 4. Fetch and build, in order

| Step | Command | Needs | Writes |
|---|---|---|---|
| Catalog | `python scripts/fetch_catalog.py` | `.env` | `data/public/catalog/` |
| Screening inputs | `python scripts/fetch_screening_data.py` | network | `data/public/gdsc/`, `data/public/cmp/` |
| Progress model | `python scripts/progress_model.py` | catalog | `docs/PROGRESS.md`, `data/derived/model_progress.csv` |
| Screening model | `python scripts/screening_model.py` | catalog, GDSC, CMP; DepMap mutations optional | `docs/SCREENING.md` |
| Metastasis model | `python scripts/metastasis_model.py` | `data/public/metmap/metmap500_met_potential.xlsx`, CMP | `docs/METASTASIS.md` |
| Culture outcomes | `python scripts/culture_outcomes.py [--snapshot LABEL]` | `data/derived/model_progress.csv` | `open_data/culture_outcomes.csv` |
| Media composition | `python scripts/media_composition.py` | catalog, recipe PDFs in `data/public/catalog/media_pdfs/<SOP>_<medium>.pdf` | `docs/MEDIA.md`, `open_data/` |

Make equivalents: `make fetch`, `make models`, `make open-data`. Screening input
checksums are pinned in [config/screening_checksums.json](../config/screening_checksums.json).
The MetMap table is a manual download (MetMap 500 supplementary table 4, or
depmap.org/metmap).

## 5. DepMap data

`scripts/fetch_depmap.py` uses the portal download API, which is often blocked by a
Cloudflare check. If it exits with that message, download by hand from
<https://depmap.org/portal/data_page/> (All Data, latest "DepMap Public" release).

Keep each release in its own folder named exactly as on the portal:

```
data/public/depmap/DepMap Public 26Q1/Model.csv
data/public/depmap/DepMap Public 26Q1/CRISPRGeneEffect.csv
...
```

| File | Read by | Location |
|---|---|---|
| `CRISPRGeneEffect.csv` | embedding_model.py | `<release>/` (last release folder in name order that has it; for `DepMap Public YYQn` names that is the newest) |
| `Model.csv` | embedding_model.py | same release folder |
| `OmicsSomaticMutations.csv` | screening_model.py (optional, personalizes mutation features) | `data/public/depmap/` top level |
| `CRISPRScreenMap.csv` | joins, see [DATA_SOURCES.md](DATA_SOURCES.md) | `<release>/` |

`fetch_depmap.py` itself writes to the top level of `data/public/depmap/` plus a
`RELEASE.txt`; move release files into their folder for the embedding.

A team mirror of the release files may exist on shared storage; ask a maintainer.
Never commit mirror links or data files.

Then build the embedding (needs numpy):

```bash
uv run --with numpy scripts/embedding_model.py     # make embedding
```

## 6. Verify data

```bash
python scripts/verify_data.py          # make verify
python scripts/verify_data.py --root /path/to/depmap
```

Checks files against [config/depmap_checksums.json](../config/depmap_checksums.json)
(sha256 + bytes, release DepMap Public 26Q1). Prints OK / MISSING / MISMATCH per
file. Exits 1 on any mismatch; missing files only warn. To pin a new release, add
its entries to the manifest after checking the release notes and schema.

## 7. Literature backend

```bash
python3 scripts/init_storage.py        # creates .secrets/ and storage/data/
```

Docker, PostgreSQL, Ollama and model providers: [LITERATURE.md](LITERATURE.md).

## 8. Explorer

```bash
python3 scripts/explore.py             # http://127.0.0.1:8765 (--port to change); make explore
python3 scripts/preview.py explorer.html   # single offline file; make preview
```

Both read only public assets under `open_data/` and `app/`.

## 9. Tests

```bash
pip install -r requirements-dev.txt && python -m pytest      # make test
uv run --python 3.12 --with pytest --with pandas --with matplotlib \
  --with scikit-learn --with scipy -- python -m pytest
```

Before a release, run the [release checks](../HANDOFF.md#release-checks).
