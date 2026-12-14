(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p4_discovery_studio/prototype.js.");
  }

  CME.registerPrototype({
    id: "p4_discovery_studio",
    shortLabel: "P4 Discovery Studio",
    name: "Discovery Studio",
    tagline: "Joint discovery workspace connecting MetMap 500 organ tropism, DepMap 26Q1 CRISPR Chronos dependency structure, and GDSC2 v8.5 virtual drug sensitivity predictions.",
    audience: "Computational biologists and preclinical screening leads",
    layout: "stacked",
    evidenceDisclaimer: "MetMap 500 colonization potentials (n >= 5 lines/group) and DepMap 26Q1 CRISPR Chronos embeddings (79 of 82 PedDep 2021 models mapped; 3 archival 20Q1 lines unmapped) are measured or derived from public releases. Virtual drug screening values (24 cancer types × 25 drugs) are GDSC2 v8.5 model-predicted mean z-scores, not measured per patient and not validated for clinical decisions.",
    slots: [
      { id: "summary", label: "MetMap 500 Organ Tropism" },
      { id: "primary", label: "CRISPR Dependency Projection" },
      { id: "secondary", label: "Virtual Drug Screening Heatmap" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p4-metastasis-tropism", variant: "organ-matrix" },
      { slot: "primary", featureId: "p4-dependency-map", variant: "curated-10" },
      { slot: "secondary", featureId: "p4-drug-heatmap", variant: "tight-bands" },
    ],
  });
})();
