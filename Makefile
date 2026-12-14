# Targets in documented order. See docs/SETUP.md.
PYTHON ?= python3

.PHONY: setup fetch models open-data embedding verify test explore preview qc

setup:
	$(PYTHON) -m pip install -r requirements.txt

fetch:
	$(PYTHON) scripts/fetch_catalog.py
	$(PYTHON) scripts/fetch_screening_data.py

models:
	$(PYTHON) scripts/progress_model.py
	$(PYTHON) scripts/screening_model.py
	$(PYTHON) scripts/metastasis_model.py

open-data:
	$(PYTHON) scripts/culture_outcomes.py
	$(PYTHON) scripts/media_composition.py

embedding:
	uv run --with numpy scripts/embedding_model.py

verify:
	$(PYTHON) scripts/verify_data.py

test:
	$(PYTHON) -m pytest

explore:
	$(PYTHON) scripts/explore.py

preview:
	$(PYTHON) scripts/preview.py explorer.html

qc:
	$(PYTHON) scripts/qc_check.py
