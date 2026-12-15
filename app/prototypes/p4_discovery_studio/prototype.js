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
    tagline: "Start with a cancer type to see what mouse metastasis measurements, cell-line CRISPR screens, and drug-response predictions can—and cannot—tell you.",
    audience: "Computational biologists and preclinical screening leads",
    layout: "stacked",
    evidenceDisclaimer: "MetMap 500 colonization potentials (n >= 5 lines/group) and DepMap 26Q1 CRISPR Chronos embeddings (79 of 82 PedDep 2021 models mapped; 3 archival 20Q1 lines unmapped) are measured or derived from public releases. Virtual drug screening values (24 cancer types × 25 drugs) are GDSC2 v8.5 model-predicted mean z-scores, not measured per patient and not validated for clinical decisions.",
    slots: [
      { id: "summary", label: "Cancer Overview & MetMap 500 Organ Tropism" },
      { id: "primary", label: "Cell-Line CRISPR Dependency Map (DepMap 26Q1)" },
      { id: "secondary", label: "Predicted Drug Sensitivity Heatmap (GDSC2 v8.5)" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p4-metastasis-tropism", variant: "organ-matrix" },
      { slot: "primary", featureId: "p4-dependency-map", variant: "curated-10" },
      { slot: "secondary", featureId: "p4-drug-heatmap", variant: "tight-bands" },
    ],
  });
})();
