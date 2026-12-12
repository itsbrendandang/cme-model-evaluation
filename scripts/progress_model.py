#!/usr/bin/env python3
"""Progress model for the verified cancer model catalog.

Every model is placed on one ordered pipeline:

  0 Verified      identity confirmed (every catalog row)
  1 Nursery       early outgrowth complete
  2 Expanded      passed expansion -> long-term model
  3 Characterized WGS/WES or RNA-seq available
  4 In DepMap     handed off for functional profiling
  5 Distributed   deposited at a public repository (ATCC / DSMZ)

plus an outcome: Active, On Hold, or Terminated (failed expansion).

Inputs:  data/public/catalog/verified_models.tsv  (scripts/fetch_catalog.py)
Outputs:
  data/derived/model_progress.csv   one row per model (git-ignored)
  docs/PROGRESS.md                  aggregate report (committed; no model IDs)
  docs/progress/*.png               charts (committed)
"""
from __future__ import annotations

import json
import pathlib
import re

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "public" / "catalog" / "verified_models.tsv"
DERIVED = ROOT / "data" / "derived"
DOCS = ROOT / "docs"
FIG = DOCS / "progress"

STAGES = ["Verified", "Nursery", "Expanded", "Characterized", "In DepMap", "Distributed"]
MIN_N = 10  # minimum group size to report a rate


def yes(s: pd.Series) -> pd.Series:
    return s.fillna("").str.strip().str.lower().eq("yes")


def parse_quarter(v: str) -> tuple[int | None, int | None]:
    v = str(v).strip()
    m = re.match(r"Q([1-4])\s+(\d{4})", v)
    if m:
        return int(m.group(2)), int(m.group(1))
    m = re.match(r"(\d{4})$", v)
    return (int(m.group(1)), None) if m else (None, None)


def build(df: pd.DataFrame) -> pd.DataFrame:
    status = df["Status in model derivation pipeline"].str.strip()
    out = pd.DataFrame(index=df.index)
    out["model_id"] = df["Internal Model ID"]
    out["depmap_id"] = df["DepMap Model ID, if applicable"].replace({"N/A": "", "-": ""}).fillna("")
    out["organ_system"] = df["Organ System"]
    out["lineage"] = df["Lineage"]
    out["diagnosis"] = df["Diagnosis"]
    out["rare_common"] = df["Rare or Common Cancer Model?"]
    out["pediatric"] = df["Pediatric?"]
    out["culture_system"] = df["Culture system"]
    out["culture_media"] = df["Culture media"]
    out["tissue_source"] = df["Patient tumor tissue or PDX tumor tissue?"].str.replace(" tumor tissue", "")
    out["sample_source"] = df["Patient sample source"]

    nursery = status.isin(["Nursery Complete", "Expansion Complete"]) | yes(df["Pass Expansion?"])
    expanded = status.eq("Expansion Complete") | yes(df["Pass Expansion?"])
    characterized = yes(df["WGS/WES data available?"]) | yes(df["RNAseq data available?"])
    depmap = yes(df["Handed off to DepMap?"])
    access = df["Accessibility"].fillna("").str.lower()
    distributed = yes(df["Deposited at ATCC?"]) | access.str.contains("atcc|dsmz")

    flags = pd.DataFrame(
        {"Verified": True, "Nursery": nursery, "Expanded": expanded,
         "Characterized": characterized, "In DepMap": depmap, "Distributed": distributed}
    )
    for s in STAGES:
        out[f"reached_{s.lower().replace(' ', '_')}"] = flags[s]
    # Furthest stage = highest stage reached (later milestones imply earlier ones in practice).
    out["stage_index"] = flags.apply(lambda r: max(i for i, s in enumerate(STAGES) if r[s]), axis=1)
    out["stage"] = out["stage_index"].map(dict(enumerate(STAGES)))
    out["outcome"] = status.map({"Terminated": "Terminated", "On Hold": "On Hold"}).fillna("Active")
    out["expansion_attempted"] = status.isin(["Expansion Complete", "Terminated"])
    out["expansion_success"] = status.eq("Expansion Complete")

    # Keep the published terminal-status denominator until conflicts are adjudicated.
    explicit = df["Pass Expansion?"].str.strip().str.lower()
    out["outcome_flag"] = ((explicit.eq("yes") & ~out["expansion_success"]) |
                           (explicit.eq("no") & ~status.eq("Terminated")))

    yq = df["Quarter model added to this list"].map(parse_quarter)
    out["year_added"] = yq.map(lambda t: t[0])
    out["quarter_added"] = yq.map(lambda t: t[1])
    out["score"] = (out["stage_index"] / (len(STAGES) - 1)).round(2)
    return out


def rate_table(m: pd.DataFrame, col: str) -> pd.DataFrame:
    g = m.groupby(col)
    t = pd.DataFrame({
        "models": g.size(),
        "expansion attempts": g["expansion_attempted"].sum(),
        "expansion success %": (g["expansion_success"].sum() / g["expansion_attempted"].sum() * 100),
        "characterized %": g["reached_characterized"].mean() * 100,
        "in DepMap %": g["reached_in_depmap"].mean() * 100,
        "distributed %": g["reached_distributed"].mean() * 100,
        "mean progress": g["score"].mean(),
    })
    t = t[t["models"] >= MIN_N].sort_values("models", ascending=False)
    return t.round(1)


def md(t: pd.DataFrame) -> str:
    t = t.reset_index()
    cols = [str(c) for c in t.columns]
    rows = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
    for _, r in t.iterrows():
        rows.append("| " + " | ".join("" if pd.isna(v) else (f"{v:g}" if isinstance(v, float) else str(v)) for v in r) + " |")
    return "\n".join(rows)


def charts(m: pd.DataFrame) -> None:
    FIG.mkdir(parents=True, exist_ok=True)

    # Funnel
    counts = [int(m[f"reached_{s.lower().replace(' ', '_')}"].sum()) for s in STAGES]
    fig, ax = plt.subplots(figsize=(8, 3.6))
    ax.barh(STAGES[::-1], counts[::-1], color="#3b6ea5")
    for i, c in enumerate(counts[::-1]):
        ax.text(c + 5, i, f"{c} ({c / counts[0]:.0%})", va="center", fontsize=9)
    ax.set_xlim(0, counts[0] * 1.2)
    ax.set_title("Models reaching each stage")
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(FIG / "funnel.png", dpi=150)
    plt.close(fig)

    # Cumulative models by year, stacked by current stage
    y = m.dropna(subset=["year_added"]).copy()
    y["year_added"] = y["year_added"].astype(int)
    pivot = y.pivot_table(index="year_added", columns="stage", values="model_id", aggfunc="count", fill_value=0)
    pivot = pivot.reindex(columns=[s for s in STAGES if s in pivot.columns]).cumsum()
    fig, ax = plt.subplots(figsize=(8, 4))
    ax.stackplot(pivot.index, pivot.T.values, labels=pivot.columns,
                 colors=["#cfd8e3", "#a7bcd6", "#7c9fc7", "#5583b5", "#3b6ea5", "#1f4e79"][: len(pivot.columns)])
    ax.set_title("Cumulative verified models by year added, by current stage")
    ax.legend(loc="upper left", fontsize=8, frameon=False)
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(FIG / "cumulative.png", dpi=150)
    plt.close(fig)

    # Expansion success by culture system
    t = rate_table(m, "culture_system").sort_values("expansion success %")
    fig, ax = plt.subplots(figsize=(7, 3))
    ax.barh(t.index, t["expansion success %"], color="#3b6ea5")
    for i, (v, n) in enumerate(zip(t["expansion success %"], t["expansion attempts"])):
        ax.text(v + 1, i, f"{v:.0f}% (n={int(n)})", va="center", fontsize=9)
    ax.set_xlim(0, 115)
    ax.set_title("Expansion success by culture system")
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(FIG / "expansion_by_culture.png", dpi=150)
    plt.close(fig)


def report(m: pd.DataFrame, meta: dict) -> str:
    n = len(m)
    reached = {s: int(m[f"reached_{s.lower().replace(' ', '_')}"].sum()) for s in STAGES}
    att, succ = int(m["expansion_attempted"].sum()), int(m["expansion_success"].sum())
    by_year = m.dropna(subset=["year_added"]).groupby(m["year_added"].dropna().astype(int))
    cohort = pd.DataFrame({
        "added": by_year.size(),
        "expanded %": by_year["reached_expanded"].mean() * 100,
        "terminated %": by_year["outcome"].apply(lambda s: (s == "Terminated").mean() * 100),
        "in DepMap %": by_year["reached_in_depmap"].mean() * 100,
        "distributed %": by_year["reached_distributed"].mean() * 100,
        "mean progress": by_year["score"].mean(),
    }).round(1)
    cohort.index.name = "year added"

    stage_tbl = pd.DataFrame({
        "models": reached,
        "% of verified": {s: round(v / n * 100, 1) for s, v in reached.items()},
        "conversion %": {s: round(reached[s] / reached[STAGES[i - 1]] * 100, 1) if 0 < i <= 2
                         else (round(reached[s] / reached["Expanded"] * 100, 1) if i > 2 else 100.0)
                         for i, s in enumerate(STAGES)},
    })
    stage_tbl.index.name = "stage"

    outcome = m.groupby(["stage", "outcome"]).size().unstack(fill_value=0).reindex(STAGES).fillna(0).astype(int)

    media = m.assign(media=m["culture_media"].str.split(r",\s*")).explode("media")
    media_tbl = rate_table(media, "media")

    sections = [
        "# Progress model",
        "",
        f"_Generated by `scripts/progress_model.py` from the public verified model catalog"
        f"{' (updated ' + meta['catalog_updated'] + ')' if meta.get('catalog_updated') else ''}. "
        "Aggregates only; per-model output is in `data/derived/model_progress.csv` (not committed)._",
        "",
        "## Pipeline",
        "",
        "Each model sits at the furthest stage it has reached, with an outcome of Active, On Hold or Terminated.",
        "",
        "```",
        "Verified -> Nursery -> Expanded -> Characterized -> In DepMap -> Distributed",
        "   0          1          2             3              4             5",
        "```",
        "",
        "| stage | definition |",
        "|---|---|",
        "| Verified | identity confirmed (genomic QC panel for 99%) |",
        "| Nursery | early outgrowth complete |",
        "| Expanded | passed expansion; long-term model |",
        "| Characterized | WGS/WES or RNA-seq available |",
        "| In DepMap | handed off for functional profiling |",
        "| Distributed | deposited at ATCC or DSMZ |",
        "",
        "Progress score = stage index / 5 (0 to 1).",
        "",
        "## Headline",
        "",
        f"- **{n}** verified models; **{reached['Expanded']}** expanded to long-term models "
        f"({reached['Expanded'] / n:.0%}).",
        f"- Expansion success: **{succ}/{att} = {succ / att:.0%}** of models that went through an expansion attempt.",
        f"- **{reached['In DepMap']}** handed to DepMap, **{reached['Distributed']}** distributed through public repositories.",
        f"- {int((m['outcome'] == 'On Hold').sum())} on hold; "
        f"{int(((m['outcome'] == 'Active') & (m['stage'] == 'Nursery')).sum())} past nursery and waiting on expansion.",
        "",
        "![funnel](progress/funnel.png)",
        "",
        "## Stage conversion",
        "",
        md(stage_tbl),
        "",
        "Conversion % is vs. the previous stage up to Expanded, then vs. Expanded: characterization, DepMap hand-off and "
        "distribution run in parallel after expansion, so they are not strict subsets of each other.",
        "",
        "### Current stage x outcome",
        "",
        md(outcome),
        "",
        "## Growth over time",
        "",
        "![cumulative](progress/cumulative.png)",
        "",
        md(cohort),
        "",
        "Recent cohorts have lower progress because they haven't had time to move through the pipeline.",
        "",
        "## By segment",
        "",
        f"Groups with fewer than {MIN_N} models are omitted.",
        "",
        "### Culture system",
        "",
        "![expansion by culture](progress/expansion_by_culture.png)",
        "",
        md(rate_table(m, "culture_system")),
    ]
    for title, col in [("Rare vs common", "rare_common"), ("Pediatric", "pediatric"),
                       ("Tissue source", "tissue_source"), ("Organ system", "organ_system"),
                       ("Sample source", "sample_source")]:
        sections += ["", f"### {title}", "", md(rate_table(m, col))]
    sections += [
        "",
        "### Culture media",
        "",
        "Models grown in more than one medium count toward each.",
        "",
        md(media_tbl),
        "",
        "## Caveats",
        "",
        "- The catalog only lists models that passed verification. Samples that never grew or failed "
        "verification are missing, so true derivation success rates are lower than shown here.",
        "- Stage dates aren't published; only the quarter a model was added is known, so time-in-stage can't be measured yet.",
        "- Media and culture system are chosen per tumor type, so differences between them are confounded with lineage.",
        "",
    ]
    return "\n".join(sections)


def main() -> None:
    df = pd.read_csv(SRC, sep="\t", dtype=str).fillna("")
    m = build(df)
    DERIVED.mkdir(parents=True, exist_ok=True)
    m.to_csv(DERIVED / "model_progress.csv", index=False)
    from culture_outcomes import export
    charts(m)
    meta_path = SRC.parent / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    (DOCS / "PROGRESS.md").write_text(report(m, meta))
    export(DERIVED / "model_progress.csv", ROOT / "open_data/culture_outcomes.csv",
           meta.get("catalog_updated", "Unknown"))
    print(f"{len(m)} models -> data/derived/model_progress.csv, docs/PROGRESS.md, docs/progress/*.png")


if __name__ == "__main__":
    main()
