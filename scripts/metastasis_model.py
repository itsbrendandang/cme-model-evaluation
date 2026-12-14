"""Metastatic potential by organ, from MetMap 500.

MetMap (Jin et al., Nature 2020) injected barcoded pools of ~500 cancer cell lines into mice
and measured how well each line colonised brain, lung, liver, bone and kidney. This script:

1. Joins MetMap lines to Cell Model Passports (cancer type, driver mutations, MSI).
2. Summarises metastatic potential by cancer type and organ.
3. Tests which driver mutations go with higher/lower potential per organ.
4. Cross-validates a ridge model (cancer type +/- mutations) per organ.
5. Predicts organ-specific metastatic potential for the verified model catalog.

Input:  data/public/metmap/metmap500_met_potential.xlsx  (MetMap 500 supplementary table 4;
        download manually from the paper or depmap.org/metmap)
Output: docs/METASTASIS.md, docs/metastasis/*.png, data/derived/catalog_metastasis.csv
"""
from __future__ import annotations

import re
import sys
import pathlib

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from scipy.stats import spearmanr, mannwhitneyu
from sklearn.linear_model import RidgeCV
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import KFold

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from screening_model import ROOT, PUB, DERIVED, DOCS, ALPHAS, design, catalog_features, md  # noqa: E402

FIG = DOCS / "metastasis"
ORGANS = ["brain", "lung", "liver", "bone", "kidney", "all5"]
METASTATIC = -2.0       # mean log10 met potential above this = metastatic (MetMap convention);
                        # -4 to -2 weakly metastatic, about -4 = not detected
MIN_TYPE_LINES = 5
MIN_MUT_LINES = 10
FOLDS = 5
SEED = 0


def norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(s).upper())


def load():
    xl = pd.read_excel(PUB / "metmap" / "metmap500_met_potential.xlsx", sheet_name=None)
    frames = []
    for organ in ORGANS:
        d = xl[f"metp500.{organ}"].rename(columns={"Unnamed: 0": "ccle_name"})
        frames.append(d.assign(organ=organ))
    met = pd.concat(frames)

    models = pd.read_csv(PUB / "cmp" / "model_list.csv.gz", low_memory=False)
    by_ccle = dict(zip(models["CCLE_ID"].astype(str), models["model_id"]))
    by_name = dict(zip(models["model_name"].map(norm), models["model_id"]))
    met["model_id"] = met["ccle_name"].map(by_ccle)
    miss = met["model_id"].isna()
    met.loc[miss, "model_id"] = met.loc[miss, "ccle_name"].str.split("_").str[0].map(norm).map(by_name)
    unmatched = sorted(met.loc[met["model_id"].isna(), "ccle_name"].unique())
    met = met.dropna(subset=["model_id"])

    models = models.set_index("model_id")
    lines = sorted(met["model_id"].unique())
    ctype = models.loc[lines, "cancer_type"].fillna("Other Solid Cancers")
    counts = ctype.value_counts()
    ctype = ctype.where(ctype.map(counts) >= MIN_TYPE_LINES, "Other Solid Cancers")

    muts = pd.read_csv(PUB / "cmp" / "mutations_summary.csv.gz", low_memory=False)
    muts = muts[(muts["cancer_driver"].astype(str).str.lower().isin(["t", "true"]))
                & (muts["coding"].astype(str).str.lower().isin(["t", "true"]))]
    mut = (muts[muts["model_id"].isin(lines)].assign(v=1)
           .pivot_table(index="model_id", columns="gene_symbol", values="v", aggfunc="max", fill_value=0)
           .reindex(lines, fill_value=0))
    mut = mut.loc[:, mut.sum() >= MIN_MUT_LINES]
    msi = models.loc[lines, "msi_status"].astype(str).str.upper().eq("MSI").astype(int)
    return met, ctype, mut, msi, unmatched


def associations(met, X, ctype) -> pd.DataFrame:
    """Mutated vs wild-type, raw and within cancer type (residual after removing the type mean)."""
    rows = []
    feats = [c for c in X.columns if c.startswith("mut:") or c == "MSI-high"]
    for organ in ORGANS:
        y = met[met.organ == organ].groupby("model_id")["mean"].mean().reindex(X.index)
        resid = y - y.groupby(ctype.reindex(X.index).values).transform("mean")
        for f in feats:
            on = X[f] > 0
            if on.sum() < MIN_MUT_LINES:
                continue
            rows.append({"organ": organ, "feature": f, "n_mutated": int(on.sum()),
                         "mean_mutated": y[on].mean(), "mean_wildtype": y[~on].mean(),
                         "difference": y[on].mean() - y[~on].mean(),
                         "p": mannwhitneyu(y[on], y[~on]).pvalue,
                         "within_type_difference": resid[on].mean() - resid[~on].mean(),
                         "p_within": mannwhitneyu(resid[on], resid[~on]).pvalue})
    a = pd.DataFrame(rows)
    a["q"], a["q_within_type"] = bh(a["p"]), bh(a["p_within"])
    return a.sort_values("p").reset_index(drop=True)


def bh(p: pd.Series) -> pd.Series:
    """Benjamini-Hochberg q-values."""
    order = p.sort_values()
    q = (order * len(p) / np.arange(1, len(p) + 1))[::-1].cummin()[::-1].clip(upper=1)
    return q.reindex(p.index)


def cross_validate(met, X, type_cols):
    rows, preds = [], {}
    for organ in ORGANS:
        y = met[met.organ == organ].groupby("model_id")["mean"].mean().reindex(X.index).to_numpy()
        p = {"full": np.zeros(len(y)), "type_only": np.zeros(len(y)), "selected": np.zeros(len(y))}
        for tr, te in KFold(FOLDS, shuffle=True, random_state=SEED).split(X):
            fits = {}
            for name, cols in (("full", X.columns), ("type_only", type_cols)):
                mdl = RidgeCV(alphas=ALPHAS).fit(X.iloc[tr][cols], y[tr])
                p[name][te] = mdl.predict(X.iloc[te][cols])
                fits[name] = mdl.best_score_
            pick = "full" if fits["full"] > fits["type_only"] else "type_only"
            p["selected"][te] = p[pick][te]
        lab = y > METASTATIC
        rows.append({"organ": organ, "n_lines": len(y), "metastatic_rate": lab.mean(),
                     "spearman": spearmanr(p["selected"], y)[0],
                     "spearman_type_only": spearmanr(p["type_only"], y)[0],
                     "spearman_full": spearmanr(p["full"], y)[0],
                     "auc_metastatic": roc_auc_score(lab, p["selected"]) if 0 < lab.mean() < 1 else np.nan})
        preds[organ] = p["selected"]
    return pd.DataFrame(rows)


def fit(met, X, type_cols):
    fitted = {}
    for organ in ORGANS:
        y = met[met.organ == organ].groupby("model_id")["mean"].mean().reindex(X.index).to_numpy()
        full = RidgeCV(alphas=ALPHAS).fit(X, y)
        tonly = RidgeCV(alphas=ALPHAS).fit(X[type_cols], y)
        if tonly.best_score_ >= full.best_score_:
            full.coef_ = pd.Series(tonly.coef_, index=type_cols).reindex(X.columns, fill_value=0.0).to_numpy()
            full.intercept_ = tonly.intercept_
        fitted[organ] = full
    return fitted


def main() -> None:
    FIG.mkdir(parents=True, exist_ok=True)
    DERIVED.mkdir(parents=True, exist_ok=True)
    met, ctype, mut, msi, unmatched = load()
    types = sorted(ctype.unique())
    X = design(ctype, mut, msi, types)
    type_cols = [c for c in X.columns if c.startswith("type:")]

    wide = met.pivot_table(index="model_id", columns="organ", values="mean")[ORGANS]
    pen = met.pivot_table(index="model_id", columns="organ", values="penetrance")[ORGANS]  # noqa: F841
    by_type = wide.groupby(ctype.reindex(wide.index).values)
    type_mean = by_type.mean()
    type_rate = (wide > METASTATIC).groupby(ctype.reindex(wide.index).values).mean()
    type_n = by_type.size().rename("n_lines")

    assoc = associations(met, X, ctype)
    cv = cross_validate(met, X, type_cols)
    fitted = fit(met, X, type_cols)

    # catalog predictions
    Xc, meta = catalog_features(X, ctype, types)
    pred = pd.DataFrame({o: fitted[o].predict(Xc) for o in ORGANS}, index=Xc.index)
    out = meta.join(pred.add_prefix("pred_met_"), on="catalog_row", validate="one_to_one").set_index("model_id")
    out.to_csv(DERIVED / "catalog_metastasis.csv")
    cat_summary = (out.groupby("screening_cancer_type")[[f"pred_met_{o}" for o in ORGANS]].mean()
                   .join(out.groupby("screening_cancer_type").size().rename("catalog_models"))
                   .sort_values("pred_met_all5", ascending=False))

    # figures
    order = type_mean.join(type_n).query("n_lines >= @MIN_TYPE_LINES").sort_values("all5", ascending=False)
    fig, ax = plt.subplots(figsize=(7, 0.32 * len(order) + 1.5))
    im = ax.imshow(order[ORGANS].to_numpy(), cmap="magma", aspect="auto", vmin=-4, vmax=0.5)
    ax.set_xticks(range(len(ORGANS)), ORGANS)
    ax.set_yticks(range(len(order)), [f"{t} ({int(n)})" for t, n in zip(order.index, order.n_lines)], fontsize=7)
    fig.colorbar(im, label="mean log10 metastatic potential")
    ax.set_title("MetMap 500: metastatic potential by cancer type and organ")
    fig.tight_layout(); fig.savefig(FIG / "type_by_organ.png", dpi=150); plt.close(fig)

    fig, ax = plt.subplots(figsize=(6, 3.5))
    x = np.arange(len(cv))
    ax.bar(x - 0.2, cv["spearman_type_only"], 0.4, label="cancer type only")
    ax.bar(x + 0.2, cv["spearman"], 0.4, label="selected (type +/- mutations)")
    ax.set_xticks(x, cv["organ"]); ax.set_ylabel("CV Spearman (unseen lines)"); ax.legend(fontsize=8)
    fig.tight_layout(); fig.savefig(FIG / "cv.png", dpi=150); plt.close(fig)

    # report
    sig = assoc[(assoc["q"] < 0.1) | (assoc["q_within_type"] < 0.1)].copy()
    sig["direction"] = np.where(sig["difference"] > 0, "more metastatic", "less metastatic")
    corr = wide.corr(method="spearman").round(2)
    tbl = order[ORGANS].join(type_rate[ORGANS].add_suffix(" %met").mul(100).round(0).astype(int)).join(type_n)
    tbl.round(2).to_csv(ROOT / "open_data/metastasis.csv", index_label="cancer type")
    lines = [
        "# CME - Model Evaluation: metastatic potential",
        "",
        "_Generated by `scripts/metastasis_model.py`. Data: MetMap 500 (Jin et al., Nature 2020), joined to",
        "Cell Model Passports for cancer type and driver mutations. Per-model predictions stay in `data/derived/`._",
        "",
        "## What MetMap measures",
        "",
        "About 500 barcoded cancer cell lines were injected into mice together; sequencing each organ afterwards",
        "shows how well each line colonised **brain, lung, liver, bone and kidney**. The score is log10",
        f"metastatic potential: about -4 means not detected, -4 to -2 weakly metastatic, above {METASTATIC:g} metastatic.",
        "Penetrance is the fraction of animals in which the line was found.",
        "",
        f"- Lines in MetMap: {met['ccle_name'].nunique() + len(unmatched)}; joined to Cell Model Passports: "
        f"**{wide.shape[0]}** (unmatched: {', '.join(unmatched) or 'none'})",
        f"- Cancer types: {len(types)}; driver-mutation features: {mut.shape[1]} genes with >= {MIN_MUT_LINES} mutated lines, plus MSI",
        f"- Metastatic (> {METASTATIC:g}) per organ: "
        + ", ".join(f"{o} {(wide[o] > METASTATIC).mean():.0%}" for o in ORGANS),
        "",
        "## By cancer type",
        "",
        "Mean log10 potential per organ, and % of lines metastatic to that organ (cancer types with "
        f">= {MIN_TYPE_LINES} lines).",
        "",
        "![type by organ](metastasis/type_by_organ.png)",
        "",
        md(tbl.reset_index().rename(columns={"index": "cancer type"}), "{:.2f}"),
        "",
        "Organ potentials are correlated (Spearman across lines); a line that seeds one organ often seeds others:",
        "",
        md(corr.reset_index().rename(columns={"organ": ""}), "{:.2f}"),
        "",
        "## Mutations associated with metastasis",
        "",
        "Mann-Whitney test of mutated vs wild-type lines per organ, Benjamini-Hochberg q < 0.1 on either test.",
        "`difference` is raw; `within_type_difference` compares lines after subtracting their cancer type's",
        "mean, so it is not driven by lineage (e.g. BRAF being common in melanoma).",
        "",
        md(sig[["organ", "feature", "n_mutated", "mean_mutated", "mean_wildtype", "difference", "q",
                "within_type_difference", "q_within_type", "direction"]]
           .head(25), "{:.3g}") if len(sig) else "_No associations pass q < 0.1._",
        "",
        "## Can it be predicted for unseen lines?",
        "",
        "Ridge regression per organ, 5-fold cross-validation with whole lines held out. Each fold chooses",
        "cancer type alone or cancer type + mutations on its training data.",
        "",
        "![cv](metastasis/cv.png)",
        "",
        md(cv, "{:.2f}"),
        "",
        "## Predicted metastatic potential for the verified model catalog",
        "",
        "Mean predicted log10 potential per organ for catalog models, by cancer type. Most catalog models are",
        "predicted from cancer type only (DepMap mutation data not yet loaded), so this reflects lineage.",
        "",
        md(cat_summary.reset_index().rename(columns={"screening_cancer_type": "cancer type"}), "{:.2f}"),
        "",
        "## Caveats",
        "",
        "- Mouse xenograft (immunodeficient), pooled injection; not the same as metastasis in patients.",
        "- Cell lines, not patient tumors; one injection route per experiment.",
        "- Organ potentials share a strong overall 'metastatic fitness' component.",
    ]
    (DOCS / "METASTASIS.md").write_text("\n".join(lines) + "\n")
    print(cv.round(3).to_string(index=False))
    print(f"significant associations (q<0.1): {len(sig)}; unmatched lines: {len(unmatched)}")
    print("wrote docs/METASTASIS.md, docs/metastasis/*.png, data/derived/catalog_metastasis.csv")


if __name__ == "__main__":
    main()
