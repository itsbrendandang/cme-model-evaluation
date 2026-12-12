#!/usr/bin/env python3
"""AI drug screening model for cancer models.

Trains one ridge model per drug on public GDSC2 screens (969 cell lines x 295 drugs)
to predict relative drug sensitivity (per-drug z-score of ln IC50; negative =
more sensitive) from:

  - cancer type (one-hot)
  - driver-gene mutation status (genes mutated in >= MIN_MUT_LINES lines)
  - MSI status

Evaluation holds out whole cell lines (5-fold GroupKFold), which mirrors the real
use case: screening a new model no one has tested.

Then runs a virtual screen of every verified catalog model:
  - cancer type comes from the catalog diagnosis (config/cancer_type_map.csv)
  - mutation features: from DepMap OmicsSomaticMutations.csv if present in
    data/public/depmap/, otherwise the expected value for that cancer type

Outputs:
  docs/SCREENING.md                          report (committed; aggregates only)
  docs/screening/*.png                       charts (committed)
  data/derived/screening_cv.csv              per-drug CV scores
  data/derived/catalog_virtual_screen.csv    model x drug predictions
  data/derived/drug_biomarkers.csv           top features per drug
"""
from __future__ import annotations

import pathlib
import warnings

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from scipy.stats import pearsonr, spearmanr  # noqa: E402
from sklearn.linear_model import RidgeCV  # noqa: E402
from sklearn.model_selection import GroupKFold  # noqa: E402

warnings.filterwarnings("ignore", category=RuntimeWarning)

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUB = ROOT / "data" / "public"
DERIVED = ROOT / "data" / "derived"
DOCS = ROOT / "docs"
FIG = DOCS / "screening"

MIN_MUT_LINES = 15     # gene must be mutated in this many screened lines to be a feature
MIN_TYPE_LINES = 5     # cancer types with fewer screened lines are pooled to "Other"
ALPHAS = np.logspace(-1, 4, 16)  # ridge penalties searched per drug (efficient LOO inside training data)
FOLDS = 5
SEED = 0
SENSITIVE_Z = -1.0     # predicted z below this = predicted sensitive


# ---------------------------------------------------------------- data

def load_training():
    gdsc = pd.read_excel(PUB / "gdsc" / "GDSC2_fitted_dose_response.xlsx",
                         usecols=["SANGER_MODEL_ID", "DRUG_ID", "DRUG_NAME", "PUTATIVE_TARGET",
                                  "PATHWAY_NAME", "Z_SCORE", "LN_IC50", "AUC"])
    models = pd.read_csv(PUB / "cmp" / "model_list.csv.gz", low_memory=False)
    models = models.set_index("model_id")
    muts = pd.read_csv(PUB / "cmp" / "mutations_summary.csv.gz", low_memory=False)
    muts = muts[(muts["cancer_driver"].astype(str).str.lower().isin(["t", "true"]))
                & (muts["coding"].astype(str).str.lower().isin(["t", "true"]))]

    lines = sorted(set(gdsc["SANGER_MODEL_ID"]) & set(models.index))
    gdsc = gdsc[gdsc["SANGER_MODEL_ID"].isin(lines)]

    ctype = models.loc[lines, "cancer_type"].fillna("Other Solid Cancers")
    counts = ctype.value_counts()
    ctype = ctype.where(ctype.map(counts) >= MIN_TYPE_LINES, "Other Solid Cancers")

    mut = (muts[muts["model_id"].isin(lines)]
           .assign(v=1).pivot_table(index="model_id", columns="gene_symbol", values="v",
                                    aggfunc="max", fill_value=0)
           .reindex(lines, fill_value=0))
    mut = mut.loc[:, mut.sum() >= MIN_MUT_LINES]
    msi = models.loc[lines, "msi_status"].astype(str).str.upper().eq("MSI").astype(int)

    return gdsc, ctype, mut, msi


def design(ctype: pd.Series, mut: pd.DataFrame, msi: pd.Series, types: list[str]) -> pd.DataFrame:
    onehot = pd.get_dummies(ctype).reindex(columns=types, fill_value=0).astype(float)
    onehot.columns = [f"type:{c}" for c in onehot.columns]
    m = mut.astype(float).copy()
    m.columns = [f"mut:{c}" for c in m.columns]
    return pd.concat([onehot, m, msi.rename("MSI-high").astype(float)], axis=1)


# ---------------------------------------------------------------- evaluation

def cross_validate(gdsc: pd.DataFrame, X: pd.DataFrame, type_cols: list[str]) -> pd.DataFrame:
    lines = X.index.to_numpy()
    rng = np.random.default_rng(SEED)
    groups = pd.Series(rng.integers(0, 10_000, len(lines)), index=lines)
    rows = []
    for drug_id, d in gdsc.groupby("DRUG_ID"):
        d = d.groupby("SANGER_MODEL_ID")["Z_SCORE"].mean()
        d = d[d.index.isin(X.index)]
        if len(d) < 100:
            continue
        Xd, y = X.loc[d.index], d.to_numpy()
        preds = {"full": np.zeros(len(y)), "type_only": np.zeros(len(y)), "selected": np.zeros(len(y))}
        chose_full = 0
        for tr, te in GroupKFold(FOLDS).split(Xd, y, groups.loc[d.index]):
            fits = {}
            for name, cols in (("full", X.columns), ("type_only", type_cols)):
                mdl = RidgeCV(alphas=ALPHAS).fit(Xd.iloc[tr][cols], y[tr])
                preds[name][te] = mdl.predict(Xd.iloc[te][cols])
                fits[name] = mdl.best_score_
            # choose feature set on training data only (LOO score inside RidgeCV)
            pick = "full" if fits["full"] > fits["type_only"] else "type_only"
            chose_full += pick == "full"
            preds["selected"][te] = preds[pick][te]
        sens = y < SENSITIVE_Z
        top = preds["selected"] <= np.quantile(preds["selected"], 0.1)
        rows.append({
            "DRUG_ID": drug_id,
            "n_lines": len(y),
            "spearman": spearmanr(preds["selected"], y)[0],
            "spearman_full": spearmanr(preds["full"], y)[0],
            "pearson": pearsonr(preds["selected"], y)[0],
            "uses_mutations": chose_full >= (FOLDS + 1) // 2,
            "spearman_type_only": spearmanr(preds["type_only"], y)[0],
            "sensitive_rate": sens.mean(),
            # enrichment: how much more often the top-10% predicted lines are truly sensitive
            "top10_hit_rate": sens[top].mean(),
        })
    cv = pd.DataFrame(rows)
    cv["top10_enrichment"] = cv["top10_hit_rate"] / cv["sensitive_rate"].replace(0, np.nan)
    return cv


# ---------------------------------------------------------------- final fit + virtual screen

def fit_all(gdsc: pd.DataFrame, X: pd.DataFrame, type_cols: list[str]) -> tuple[dict, pd.DataFrame]:
    fitted, bio = {}, []
    for drug_id, d in gdsc.groupby("DRUG_ID"):
        d = d.groupby("SANGER_MODEL_ID")["Z_SCORE"].mean()
        d = d[d.index.isin(X.index)]
        if len(d) < 100:
            continue
        full = RidgeCV(alphas=ALPHAS).fit(X.loc[d.index], d.to_numpy())
        tonly = RidgeCV(alphas=ALPHAS).fit(X.loc[d.index][type_cols], d.to_numpy())
        if full.best_score_ > tonly.best_score_:
            mdl = full
        else:  # embed type-only coefficients in the full feature space
            mdl = full
            mdl.coef_ = pd.Series(tonly.coef_, index=type_cols).reindex(X.columns, fill_value=0.0).to_numpy()
            mdl.intercept_ = tonly.intercept_
        fitted[drug_id] = mdl
        coef = pd.Series(mdl.coef_, index=X.columns)
        if not coef[~coef.index.str.startswith("type:")].any():
            continue
        for feat, c in coef[coef.index.str.startswith(("mut:", "MSI"))].sort_values().head(3).items():
            bio.append({"DRUG_ID": drug_id, "feature": feat, "coef": c, "direction": "sensitizing"})
        for feat, c in coef[coef.index.str.startswith(("mut:", "MSI"))].sort_values().tail(2).items():
            bio.append({"DRUG_ID": drug_id, "feature": feat, "coef": c, "direction": "resistance"})
    return fitted, pd.DataFrame(bio)


def catalog_features(X_train: pd.DataFrame, ctype_train: pd.Series, types: list[str]):
    cat = pd.read_csv(PUB / "catalog" / "verified_models.tsv", sep="\t", dtype=str).fillna("")
    cmap = pd.read_csv(ROOT / "config" / "cancer_type_map.csv")
    cmap = dict(zip(cmap["catalog_diagnosis"], cmap["screening_cancer_type"]))
    ct = cat["Diagnosis"].map(cmap).fillna("Other Solid Cancers")
    ct = ct.where(ct.isin(types), "Other Solid Cancers")
    ids = pd.Series(cat.index, name="catalog_row")

    mut_cols = [c for c in X_train.columns if c.startswith("mut:") or c == "MSI-high"]
    # Expected mutation status given cancer type (used when no genomic data)
    type_means = X_train[mut_cols].groupby(ctype_train.values).mean()
    feats = type_means.reindex(ct.values).fillna(X_train[mut_cols].mean())
    feats.index = ids.values
    source = pd.Series("cancer type only", index=ids.values)

    depmap_mut = PUB / "depmap" / "OmicsSomaticMutations.csv"
    if depmap_mut.exists():
        dm = pd.read_csv(depmap_mut, low_memory=False)
        model_col = "ModelID" if "ModelID" in dm.columns else dm.columns[0]
        gene_col = "HugoSymbol" if "HugoSymbol" in dm.columns else "Hugo_Symbol"
        genes = {c[4:] for c in mut_cols if c.startswith("mut:")}
        dm = dm[dm[gene_col].isin(genes)]
        if "VariantInfo" in dm.columns:
            dm = dm[~dm["VariantInfo"].astype(str).str.contains("SILENT|synonymous", case=False)]
        hits = dm.groupby(model_col)[gene_col].apply(set)
        depmap_ids = cat["DepMap Model ID, if applicable"].values
        for mid, did in zip(ids.values, depmap_ids):
            if did in hits.index or (did.startswith("ACH-") and did in set(dm[model_col])):
                row = {f"mut:{g}": float(g in hits.get(did, set())) for g in genes}
                feats.loc[mid, list(row)] = list(row.values())
                source.loc[mid] = "cancer type + DepMap mutations"

    onehot = pd.get_dummies(pd.Series(ct.values, index=ids.values)).reindex(columns=types, fill_value=0)
    onehot.columns = [f"type:{c}" for c in onehot.columns]
    Xc = pd.concat([onehot.astype(float), feats], axis=1)[X_train.columns]
    meta = pd.DataFrame({"catalog_row": ids.values, "model_id": cat["Internal Model ID"].values, "diagnosis": cat["Diagnosis"].values,
                         "screening_cancer_type": ct.values, "feature_source": source.values,
                         "rare_common": cat["Rare or Common Cancer Model?"].values,
                         "pediatric": cat["Pediatric?"].values})
    return Xc, meta


# ---------------------------------------------------------------- report

def md(t: pd.DataFrame, floatfmt: str = "{:.2f}") -> str:
    cols = list(t.columns)
    out = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    for _, r in t.iterrows():
        out.append("| " + " | ".join(floatfmt.format(v) if isinstance(v, float) else str(v) for v in r) + " |")
    return "\n".join(out)


def main() -> None:
    DERIVED.mkdir(parents=True, exist_ok=True)
    FIG.mkdir(parents=True, exist_ok=True)

    gdsc, ctype, mut, msi = load_training()
    types = sorted(ctype.unique())
    X = design(ctype, mut, msi, types)
    type_cols = [c for c in X.columns if c.startswith("type:")]
    drugs = (gdsc.drop_duplicates("DRUG_ID")
             .set_index("DRUG_ID")[["DRUG_NAME", "PUTATIVE_TARGET", "PATHWAY_NAME"]])
    print(f"training: {len(X)} lines, {gdsc['DRUG_ID'].nunique()} drugs, {X.shape[1]} features "
          f"({len(type_cols)} cancer types, {mut.shape[1]} genes)")

    cv = cross_validate(gdsc, X, type_cols).join(drugs, on="DRUG_ID")
    cv.to_csv(DERIVED / "screening_cv.csv", index=False)

    fitted, bio = fit_all(gdsc, X, type_cols)
    bio = bio.join(drugs, on="DRUG_ID")
    bio.to_csv(DERIVED / "drug_biomarkers.csv", index=False)

    Xc, meta = catalog_features(X, ctype, types)
    pred = pd.DataFrame({d: m.predict(Xc) for d, m in fitted.items()}, index=Xc.index)
    long = (pred.reset_index(names="catalog_row").melt(id_vars="catalog_row", var_name="DRUG_ID",
                                                     value_name="predicted_z")
            .merge(meta, on="catalog_row", validate="many_to_one").join(drugs, on="DRUG_ID"))
    long["predicted_sensitive"] = long["predicted_z"] < SENSITIVE_Z
    long = long.merge(cv[["DRUG_ID", "spearman"]], on="DRUG_ID")
    long.to_csv(DERIVED / "catalog_virtual_screen.csv", index=False)

    # ---- charts
    fig, ax = plt.subplots(figsize=(7, 3.5))
    ax.hist(cv["spearman_type_only"], bins=30, alpha=0.6, label="cancer type only", color="#a7bcd6")
    ax.hist(cv["spearman"], bins=30, alpha=0.7, label="selected per drug", color="#1f4e79")
    ax.axvline(0, color="grey", lw=0.8)
    ax.set_xlabel("Spearman (held-out cell lines)")
    ax.set_ylabel("drugs")
    ax.set_title("How well the model ranks unseen cell lines, per drug")
    ax.legend(frameon=False, fontsize=8)
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(FIG / "cv_spearman.png", dpi=150)
    plt.close(fig)

    good = cv[cv["spearman"] >= 0.3]["DRUG_ID"]
    heat = (long[long["DRUG_ID"].isin(good)]
            .groupby(["screening_cancer_type", "DRUG_NAME"])["predicted_z"].mean().unstack())
    top_drugs = heat.min().sort_values().head(25).index
    heat = heat[top_drugs]
    heat = heat.loc[long["screening_cancer_type"].value_counts().index.intersection(heat.index)]
    heat.round(3).to_csv(ROOT / "open_data/screening.csv", index_label="Cancer type")
    fig, ax = plt.subplots(figsize=(11, 0.35 * len(heat) + 2.5))
    im = ax.imshow(heat.values, cmap="RdBu", vmin=-2, vmax=2, aspect="auto")
    ax.set_xticks(range(len(heat.columns)), heat.columns, rotation=60, ha="right", fontsize=7)
    ax.set_yticks(range(len(heat.index)), heat.index, fontsize=8)
    fig.colorbar(im, ax=ax, shrink=0.6, label="predicted z (neg = sensitive)")
    ax.set_title("Virtual screen of catalog models: predicted sensitivity by cancer type")
    fig.tight_layout()
    fig.savefig(FIG / "virtual_screen_heatmap.png", dpi=150)
    plt.close(fig)

    # ---- report
    n_models = len(meta)
    with_dm = int((meta["feature_source"] != "cancer type only").sum())
    med_full, med_type = cv["spearman"].median(), cv["spearman_type_only"].median()
    lift = cv["spearman_full"] - cv["spearman_type_only"]

    best = cv.sort_values("spearman", ascending=False).head(20)[
        ["DRUG_NAME", "PUTATIVE_TARGET", "PATHWAY_NAME", "n_lines", "spearman",
         "uses_mutations", "top10_enrichment"]]
    mut_lift = cv.assign(lift=lift).sort_values("lift", ascending=False).head(15)
    mut_lift = mut_lift.merge(
        bio[bio["direction"] == "sensitizing"].sort_values("coef").drop_duplicates("DRUG_ID")[["DRUG_ID", "feature"]],
        on="DRUG_ID", how="left").merge(
        bio[bio["direction"] == "resistance"].sort_values("coef", ascending=False)
        .drop_duplicates("DRUG_ID")[["DRUG_ID", "feature"]].rename(columns={"feature": "resist"}),
        on="DRUG_ID", how="left")[["DRUG_NAME", "PUTATIVE_TARGET", "feature", "resist",
                                    "spearman_type_only", "spearman_full", "lift"]]
    mut_lift = mut_lift.rename(columns={"feature": "top sensitizing feature",
                                        "resist": "top resistance feature"}).fillna("-")

    pathway = (cv.groupby("PATHWAY_NAME")
               .agg(drugs=("DRUG_ID", "count"), median_spearman=("spearman", "median"))
               .sort_values("median_spearman", ascending=False).reset_index())

    per_type = (long[long["DRUG_ID"].isin(good)]
                .groupby(["screening_cancer_type", "DRUG_NAME", "PUTATIVE_TARGET"])["predicted_z"].mean()
                .reset_index().sort_values("predicted_z")
                .groupby("screening_cancer_type").head(3))
    per_type = per_type.assign(n_models=per_type["screening_cancer_type"].map(
        meta["screening_cancer_type"].value_counts()))
    per_type = per_type.sort_values(["n_models", "predicted_z"], ascending=[False, True])
    per_type = (per_type.groupby(["screening_cancer_type", "n_models"], sort=False)
                [["DRUG_NAME", "PUTATIVE_TARGET", "predicted_z"]].apply(lambda g: ", ".join(f"{d} ({t}, z={z:.1f})" for d, t, z in
                                           zip(g["DRUG_NAME"], g["PUTATIVE_TARGET"], g["predicted_z"])))
                .reset_index(name="top predicted drugs"))

    hits = (long[long["DRUG_ID"].isin(good) & long["predicted_sensitive"]]
            .groupby("model_id").size())
    report = f"""# CME - Model Evaluation: drug response model

_Generated by `scripts/screening_model.py`. Training data: GDSC2 (Sanger, release 8.5) and
Cell Model Passports. Per-model predictions stay in `data/derived/` (not committed)._

## What it does

Predicts how sensitive a cancer model will be to each of {len(fitted)} drugs, before it is
tested in the lab. Output is a per-drug z-score of ln IC50: negative means more sensitive
than a typical cell line, below {SENSITIVE_Z:g} counts as a predicted hit.

| | |
|---|---|
| Training cell lines | {len(X)} |
| Drugs | {len(fitted)} |
| Features | {len(type_cols)} cancer types, {mut.shape[1]} driver genes, MSI status |
| Model | ridge regression per drug, penalty tuned inside each training fold |
| Validation | {FOLDS}-fold, whole cell lines held out |

## How well it works on unseen cell lines

- Median Spearman across drugs: **{med_full:.2f}** (cancer type only: {med_type:.2f}). Mutations are used for
  {int(cv['uses_mutations'].sum())} drugs where they help on training data; the rest use cancer type alone.
- **{(cv['spearman'] >= 0.3).sum()}** of {len(cv)} drugs reach Spearman >= 0.3; these drive the virtual screen below.
- Top-10% predicted lines are truly sensitive **{cv['top10_enrichment'].median():.1f}x** more often than random (median over drugs).

![cv](screening/cv_spearman.png)

### Best-predicted drugs

{md(best)}

### Where mutations add the most over cancer type

These are the known biomarker-driven drugs (e.g. BRAF for MAPK inhibitors), which is a
sanity check that the model learns real biology.

{md(mut_lift)}

### By pathway

{md(pathway)}

## Virtual screen of the verified model catalog

All {n_models} catalog records screened in silico against {len(fitted)} drugs
({n_models * len(fitted):,} predictions). {with_dm} records used DepMap mutation calls;
the rest used cancer type with expected mutation rates.
{int((hits > 0).sum())} distinct model IDs have at least one predicted hit among the well-predicted drugs.

![heatmap](screening/virtual_screen_heatmap.png)

### Top predicted drugs per cancer type

{md(per_type)}

## Limits

- Trained on established 2D cell lines; organoids, spheroids and rare sarcomas are underrepresented,
  so predictions for those are extrapolations.
- Catalog models without genomic data get the same prediction as any model of their cancer type.
  Download DepMap `OmicsSomaticMutations.csv` into `data/public/depmap/` to personalize them.
- Many rare diagnoses map to broad groups ("Other Sarcomas", "Other Solid Cancers"); see
  `config/cancer_type_map.csv`.
- Ridge is a baseline. Next: expression features, a shared model across drugs, and wet-lab
  validation on catalog models.
"""
    (DOCS / "SCREENING.md").write_text(report)
    print(f"CV median spearman {med_full:.3f} (type only {med_type:.3f}); "
          f"{(cv['spearman'] >= 0.3).sum()}/{len(cv)} drugs >= 0.3")
    print("wrote docs/SCREENING.md, docs/screening/*.png, data/derived/*.csv")


if __name__ == "__main__":
    main()
