(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p4_discovery_studio/prototype.js.");
  }

  CME.registerPrototype({
    id: "p4_discovery_studio",
    shortLabel: "Screening & Maps",
    name: "Screening & Maps",
    tagline: "Explore mouse experiments, lab-grown cancer cells, and computer drug estimates. A cancer cell line is cancer cells taken from a patient and kept growing in a lab for research. These results are not from patients and are not medical advice.",
    layout: "stacked",
    evidenceDisclaimer: "MetMap 500 reports how cancer cells spread to organs in mice. Each cancer group has at least 5 tested cell lines. DepMap is a public database of gene-switch-off experiments on about 1,200 cancer cell lines; 26Q1 is its early-2026 release. PedDep 2021 (Dharia et al.) is a study of 82 childhood-cancer cell lines; 79 have 26Q1 data on this map and 3 older records (20Q1 release) do not. Drug scores cover 24 cancer types and 25 drugs. A computer model trained on GDSC2 v8.5 lab tests estimates drug effects on lab-grown cells, not patients. Nothing here is medical advice. 3D anatomy: HuBMAP Human Reference Atlas, CC BY 4.0.",
    slots: [
      { id: "summary", label: "Cancer overview and spread in mice (MetMap 500)" },
      { id: "primary", label: "Genes cancer cells need to survive (CRISPR screen; DepMap 26Q1)" },
      { id: "secondary", label: "Predicted drug effects on lab-grown cells (GDSC2 v8.5)" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p4-metastasis-tropism" },
      { slot: "primary", featureId: "p4-dependency-map" },
      { slot: "secondary", featureId: "p4-drug-heatmap" },
    ],
  });
})();
