(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must initialize before p8-methodology.");
  }

  CME.registerFeature({
    id: "p8-methodology",
    prototype: "p8_resources",
    title: "How each number is calculated and what it cannot tell you",
    slot: "secondary",

    mount(container, initialCtx) {
      const { el } = initialCtx.ui;
      const ev = CME.data.EVIDENCE;

      const methods = [
        {
          title: "1. Separating the five evidence categories",
          category: "measured",
          formula: "Measured cell lines ≠ Mouse spread ≠ Computer estimates ≠ Culture catalog ≠ Missing data",
          body: "These sources measure fundamentally different systems and are never combined into a single composite score. A missing entry is always labeled as missing (“No data” or “Not documented”) and is never converted to zero.",
          limit: "Cell-bank verification distinguishes Confirmed listing (TC-71 at DSMZ ACC 516), Checked: not found in DepMap 26Q1 (catalogMatch = false), and Not checked (81 unverified models).",
        },
        {
          title: "2. Patient-derived culture completion rate (83.5%)",
          category: "patient",
          formula: "Expansion complete / Known terminal outcomes = 462 / 553 = 83.5% (July 28, 2026 snapshot; 97 unresolved excluded)",
          body: "Calculated strictly across records that reached a final catalog outcome (expansion complete vs terminated) out of 650 verified direct-patient-tissue records (486 unique models).",
          limit: "Because failed attempts prior to verification are excluded from the verified catalog denominator, 83.5% cannot estimate the probability of success starting from fresh patient tissue.",
        },
        {
          title: "3. Mouse organ metastasis (MetMap 500)",
          category: "animal",
          formula: "Mean log₁₀ metastatic potential per organ; % high spread = share of lines > −2.0",
          body: "Reports 26 cancer groups with at least 5 barcoded cell lines tested per group in mice (~4 means not detected, −4 to −2 weak spread, > −2 strong spread). The 3D anatomy viewer maps these exact 5 organ scores onto HuBMAP HRA reference meshes.",
          limit: "Xenograft behavior in mice reflects cell-line biology and experimental design — not a clinical prognosis for an individual patient.",
        },
        {
          title: "4. Predicted drug sensitivity (GDSC2 v8.5)",
          category: "predicted",
          formula: "Per-drug Ridge regression z-score of ln IC50; predicted hit threshold < −1.0",
          body: "Trained with 5-fold cross-validation across 969 GDSC2 screened cell lines (295 drugs; median Spearman 0.43). The heatmap displays 25 top drugs meeting Spearman ≥ 0.3 across 24 cancer groups, using a single-hue blue ramp.",
          limit: "Scores are computer estimates averaged per cancer type rather than lab measurements on individual PedDep models or patient tumors.",
        },
        {
          title: "5. Gene dependency projection & connection map",
          category: "predicted",
          formula: "DepMap 26Q1 PCA axes (unitless); Connection Map links = Pearson r ≥ 0.50–0.70 across 25 drugs",
          body: "The dependency scatter places 1,208 DepMap 26Q1 cell lines by PCA of CRISPR gene-effect scores. The connection map links cancer types whose 25-drug predicted z-score vectors correlate above the chosen threshold, plus drug hit edges below −1.",
          limit: "Correlated drug patterns across 25 predicted drugs reflect shared computational trends, not shared tumor mutations, patient phenotypes, or causal efficacy.",
        },
        {
          title: "6. Privacy and offline execution",
          category: "measured",
          formula: "External network uploads = 0",
          body: "All search indexing, chart filtering, comparison tables, 3D projection, and CSV/Markdown/SVG/PNG exports run locally in your browser using pre-aggregated public assets under open_data/.",
          limit: "Personal shortlists, review notes, and sample timelines stored in browser localStorage stay strictly on the user's own device.",
        },
      ];

      container.replaceChildren(
        el("section", { className: "p8-module", "aria-label": "Methodology and limitations" },
          el("div", { className: "p8-methods-grid" },
            ...methods.map((m) => el("article", { className: "p8-method-card" },
              el("div", { className: "p8-method-head" },
                el("h3", null, m.title),
                el("span", { className: "cme-ev-tag", dataset: { ev: m.category } }, ev[m.category]?.short || m.category)
              ),
              el("p", { className: "cme-mono p8-formula" }, m.formula),
              el("p", { className: "p8-method-body" }, m.body),
              el("p", { className: "p8-method-limit" }, el("strong", null, "What it cannot tell you: "), m.limit)
            ))
          )
        )
      );

      return {
        update() {},
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
