#!/usr/bin/env python3
"""Parse culture media recipe PDFs into an open composition table.

Input:  data/public/catalog/media_pdfs/*.pdf   (scripts/fetch_catalog.py)
Output: open_data/media_composition.csv        one row per medium x reagent (committed)
        open_data/media_matrix.csv             media x component presence (committed)
        docs/MEDIA.md                          summary + link to growth outcomes

Requires poppler's pdftotext.
"""
from __future__ import annotations

import pathlib
import re
import subprocess

import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "public" / "catalog" / "media_pdfs"
OPEN = ROOT / "open_data"
DOCS = ROOT / "docs"

TYPES = r"(Basal Medi(?:um|a)|Serum(?: Replacement)?|Supplements?|Antibiotics?|Growth Factors?|" \
        r"Hormones?|Inhibitors?|Small Molecules?|Additives?|Conditioned Medi(?:um|a)|Buffer|Amino Acids?|Cytokines?)"
CONC = re.compile(r"(\d[\d.,]*\s*(?:%|[nµumpk]?[Mg]/?(?:mL|L)?|[nµum]?M|X|x|U/mL|ng/mL|µg/mL|ug/mL|mg/mL|g/L|mM|nM|µM|uM)"
                  r"|\d[\d.,]*\s*(?:units?/mL)|1X|-|–)\s*\*?$")


def norm_reagent(name: str) -> str:
    n = re.sub(r"\(.*?\)", "", name)            # drop stock concentrations in parentheses
    n = re.sub(r"\*", "", n)
    n = re.sub(r"\s+", " ", n).strip(" -")
    aliases = {
        "rspondini cm": "R-spondin 1 CM", "r-spondin1 cm": "R-spondin 1 CM", "rspondin1 cm": "R-spondin 1 CM",
        "r-spondin 1 cm": "R-spondin 1 CM", "wnt3a cm": "Wnt3A CM", "wnt 3a cm": "Wnt3A CM",
        "pen/strep": "Penicillin/Streptomycin", "penicillin-streptomycin": "Penicillin/Streptomycin",
        "fungizone": "Amphotericin B (Fungizone)", "noggin": "Noggin", "noggin hr": "Noggin",
        "y-27632": "Y-27632 (ROCK inhibitor)", "y27632": "Y-27632 (ROCK inhibitor)",
        "a 83-01": "A83-01", "a83-01": "A83-01", "fbs": "FBS",
    }
    return aliases.get(n.lower(), n)


def parse(pdf: pathlib.Path) -> list[dict]:
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, text=True).stdout
    # Only the recipe table: stop at the stock-preparation section
    recipe = re.split(r"Stock Prep", text, flags=re.I)[0]
    rows = []
    for line in recipe.splitlines():
        cols = [c.strip() for c in re.split(r"\s{2,}", line.strip()) if c.strip()]
        if len(cols) < 3:
            continue
        # type column: first cell after the reagent name that starts with a known type
        # ("Basal Medium", "Basal Medium + Supplements", "Supplement", ...)
        tix = next((i for i, c in enumerate(cols) if i > 0 and re.match(TYPES + r"(\s*\+.*)?$", c, flags=re.I)),
                   None)
        if tix is None:
            # type may be glued to catalogue number, e.g. "AP-4510-80 Serum"
            for i, c in enumerate(cols):
                m = re.search(TYPES + r"$", c, flags=re.I)
                if m and i > 0:
                    cols[i] = c[: m.start()].strip()
                    cols.insert(i + 1, m.group(1))
                    tix = i + 1
                    break
        if tix is None or tix == 0:
            continue
        final = cols[-1] if len(cols) > tix + 1 else ""
        rows.append({
            "reagent_raw": cols[0],
            "reagent": norm_reagent(cols[0]),
            "manufacturer": cols[1] if tix >= 2 else "",
            "catalog_no": cols[2] if tix >= 3 else "",
            "type": ("Basal Medium + Supplements" if "+" in cols[tix]
                     else cols[tix].title().replace("Supplements", "Supplement")),
            "final_concentration": final.rstrip("*").strip(),
        })
    return rows


def main() -> None:
    OPEN.mkdir(exist_ok=True)
    recipes = pd.read_csv(ROOT / "data" / "public" / "catalog" / "media_recipes.csv")
    full_names = {}
    allrows = []
    protocols = []
    for pdf in sorted(SRC.glob("*.pdf")):
        sop, medium = pdf.stem.split("_", 1)
        text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, text=True).stdout
        m = re.search(r"(?:FULL MEDIA NAMING|MEDIA FULL NAME)\s*:\s*(.+)", text)
        full_names[medium] = m.group(1).strip() if m else ""
        if "annotation" not in text.lower():
            protocols.append(medium)
            print(f"{medium:45s} protocol (no recipe table)")
            continue
        rows = parse(pdf)
        for r in rows:
            r.update({"sop": sop, "medium": medium})
        allrows += rows
        print(f"{medium:45s} {len(rows):3d} reagents")
    if not allrows:
        raise SystemExit(f"No readable recipes in {SRC}. Supply <SOP>_<medium>.pdf files and install pdftotext.")
    comp = pd.DataFrame(allrows)[["medium", "sop", "reagent", "type", "final_concentration",
                                  "manufacturer", "catalog_no", "reagent_raw"]]
    comp["medium_full_name"] = comp["medium"].map(full_names)
    version = recipes.set_index("SOP Number")[["Version", "Date"]]
    comp = comp.join(version, on="sop")
    comp.to_csv(OPEN / "media_composition.csv", index=False)

    matrix = (comp.assign(v=1).pivot_table(index="medium", columns="reagent", values="v",
                                           aggfunc="max", fill_value=0))
    matrix.to_csv(OPEN / "media_matrix.csv")

    # Link to growth outcomes from the progress model, if available
    outcome_md = ""
    prog = ROOT / "data" / "derived" / "model_progress.csv"
    if prog.exists():
        p = pd.read_csv(prog)
        p = p.assign(medium=p["culture_media"].str.split(r",\s*")).explode("medium")
        p["medium"] = p["medium"].str.strip().replace({"Line7": "Line 7", "EGM": "EGM2", "M26": "M26+"})
        g = p.groupby("medium").agg(models=("model_id", "count"),
                                    attempts=("expansion_attempted", "sum"),
                                    successes=("expansion_success", "sum"))
        g["expansion success %"] = (g["successes"] / g["attempts"] * 100).round(0)
        top_lineage = p.groupby("medium")["organ_system"].agg(lambda s: s.value_counts().index[0])
        g["most common organ system"] = top_lineage
        n_comp = comp.groupby("medium")["reagent"].nunique().rename("components")
        g = g.join(n_comp, how="left").sort_values("models", ascending=False)
        g = g[g["models"] >= 5].reset_index()
        outcome_md = "\n".join(
            ["| medium | models | components | expansion success % | most common organ system |",
             "|---|---|---|---|---|"]
            + [f"| {r['medium']} | {r['models']} | {'' if pd.isna(r['components']) else int(r['components'])} | "
               f"{'' if pd.isna(r['expansion success %']) else int(r['expansion success %'])} | "
               f"{r['most common organ system']} |" for _, r in g.iterrows()])

    common = (comp.groupby("reagent")["medium"].nunique().sort_values(ascending=False).head(25))
    per_type = comp.groupby(["medium", "type"]).size().unstack(fill_value=0)
    summary = comp.groupby("medium").agg(full_name=("medium_full_name", "first"),
                                         components=("reagent", "nunique"),
                                         basal=("reagent", lambda s: ", ".join(
                                             s[comp.loc[s.index, "type"].str.startswith("Basal")].unique())))
    lines = [
        "# Culture media composition",
        "",
        "_Generated by `scripts/media_composition.py` from the public media recipe SOPs. "
        "Open tables: [`open_data/media_composition.csv`](../open_data/media_composition.csv) "
        "(medium x reagent with concentration, supplier, catalog number) and "
        "[`open_data/media_matrix.csv`](../open_data/media_matrix.csv) (presence matrix)._",
        "",
        f"{comp['medium'].nunique()} media, {comp['reagent'].nunique()} distinct reagents, {len(comp)} recipe lines. "
        f"Conditioned-media protocols (no ingredient table): {', '.join(protocols)}.",
        "",
        "## Media",
        "",
        "| medium | full name | components | basal |",
        "|---|---|---|---|",
    ] + [f"| {m} | {r.full_name} | {r.components} | {r.basal} |" for m, r in summary.iterrows()] + [
        "",
        "## Most shared components",
        "",
        "| reagent | used in # media |",
        "|---|---|",
    ] + [f"| {k} | {v} |" for k, v in common.items()] + [
        "",
        "## Component types per medium",
        "",
        "| medium | " + " | ".join(per_type.columns) + " |",
        "|---|" + "---|" * len(per_type.columns),
    ] + [f"| {m} | " + " | ".join(str(v) for v in r) + " |" for m, r in per_type.iterrows()]
    if outcome_md:
        lines += ["", "## Media vs. growth outcomes (verified catalog)", "",
                  "Models in more than one medium count toward each. Media are chosen per tumor type, "
                  "so success rates reflect tumor type as much as the recipe.", "", outcome_md]
    (DOCS / "MEDIA.md").write_text("\n".join(lines) + "\n")
    print(f"{comp['medium'].nunique()} media, {len(comp)} rows -> open_data/, docs/MEDIA.md")


if __name__ == "__main__":
    main()
