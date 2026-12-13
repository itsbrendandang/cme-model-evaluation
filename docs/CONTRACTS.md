# Pipeline ↔ explorer contract

The explorer (`app/explorer.js`) reads the CSVs that `scripts/explore.py`
serves **by column position**. The scripts that write `open_data/` and the
explorer must change together. `tests/test_open_data_contract.py` freezes
this contract; if it fails, you changed one side without the other.

| Served as | Written by | Frozen columns |
|---|---|---|
| `/formats.csv` | `scripts/culture_outcomes.py` | All 9 headers, exact order. The explorer indexes `row[2]`, `row[4]`, `row[6]` and the snapshot in `total[8]`. |
| `/metastasis.csv` | `scripts/metastasis_model.py` | All 14 headers. Heatmap mode shows columns 0–6 and the last column. |
| `/embedding.csv` | `scripts/embedding_model.py` | All 7 headers. The scatter reads lineage `row[2]`, catalog flag `row[4]`, coordinates `row[5]`/`row[6]`. |
| `/screening.csv` | `scripts/screening_model.py` | First column `Cancer type`; drug columns are data-driven. |
| `/media.csv` | `scripts/media_composition.py` | First column `medium`; reagent columns are data-driven. |

Also frozen: every path in `explore.ASSETS` must exist, and served CSVs must
be rectangular (the explorer's parser rejects uneven rows).

To change a column: update the writing script, the explorer's indices, the
frozen list in the test, and this table in one commit.
