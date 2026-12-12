# Literature review backend

From the repository root, initialize credentials and start PostgreSQL:
```sh
python3 scripts/init_storage.py
export CME_UID="$(id -u)" CME_GID="$(id -g)"
docker compose build worker
docker compose up -d db
docker compose run --rm worker scripts/literature.py review \
  --cell-line NCI-N87 --alias NCI-N-87 --target ERBB2 \
  --question 'Was ERBB2 dependency directly tested in this cell line?' \
  --limit 5 > review.json
```
Use a separate output filename per run. The JSON contains a review_id; the database commits a complete review before printing it. A zero-hit search also gets a review ID. Searching sends cell-line names, aliases and the target to Europe PMC; the question and extraction stay local. Search covers the first page of up to 50 results. An empty search or missing full text is inconclusive.

## Optional extraction

```sh
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull qwen2.5:7b
```
Add `--model qwen2.5:7b` to the review command. Images and model weights require an initial download. Review checks up to six term-ranked abstract or open-access body excerpts per paper. Supplements, figures and tables require manual review. Results retain the prompt question, search, capture time, model name, source IDs, excerpts, locations and candidate assessment. A matching quote verifies the text exists; a scientist must still verify the interpretation. Extraction errors are recorded per paper. Dataset origin is a candidate annotation, not automatic independence checking.

## UI integration

```sh
docker compose run --rm worker scripts/literature.py export REVIEW_UUID
```
Both commands write JSON to stdout. Version 1 has a review header and a papers array. Each paper contains source + id, DOI/PMID/PMCID where available, URL, passages, retrieval_warning and assessment. Status values: retrieved_only, no_passage, extraction_failed, unverified or needs_human_review. Only the last carries a quote-backed candidate label (direct, related, insufficient). Consume the export from a trusted backend. Database credentials belong on that backend.

## Storage and running existing scripts

The default data directory is storage/data. For an existing local data tree set CME_DATA_DIR to its absolute path. The worker mounts this as /project/data; datasets and derived files persist on the host. Host docs and open_data are also mounted so existing scripts can write their usual outputs. Run individual scripts with their existing prerequisites, for example:
```sh
docker compose run --rm worker scripts/metastasis_model.py
```
For fetch_catalog.py, mount your configured .env explicitly with `docker compose run --rm -v "$PWD/.env:/project/.env:ro" worker scripts/fetch_catalog.py`. Raw files never enter the image. Keep private inputs on a trusted workstation. On Linux use the UID/GID exports above for host write access.

Postgres stores metadata and evidence snapshots in the pgdata volume. Ollama weights use a separate models volume. Services publish no host ports. The worker gets a dedicated SELECT/INSERT database login, no admin password, and a read-only root filesystem. The default deployment assumes a trusted single-user Docker host; host and Docker administrators can access stored data. Use encrypted host storage for sensitive files. No public HTTP endpoint is provided.

Back up evidence before moving machines:
```sh
docker compose exec -T db pg_dump -U postgres -d evidence --data-only -Fc > evidence.dump
```
On a newly initialized empty deployment restore with:
```sh
docker compose exec -T db pg_restore -U postgres -d evidence --single-transaction < evidence.dump
```
Back up the host dataset directories separately. Keep dumps and exports private. Compose down preserves volumes by default. Schema initialization runs on first creation of the database volume.
