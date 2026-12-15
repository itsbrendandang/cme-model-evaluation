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
    layout: "stacked",
    evidenceDisclaimer: "MetMap 500 organ scores (cancer groups with at least 5 tested cell lines) and the DepMap 26Q1 CRISPR dependency map (79 of 82 PedDep 2021 models are on the map; 3 older 20Q1 models are not) are measured or derived from public releases. Drug sensitivity values (24 cancer types × 25 drugs) are mean z-scores predicted by a model trained on GDSC2 v8.5; they are not measured in patients and not validated for clinical decisions. 3D anatomy: HuBMAP Human Reference Atlas, CC BY 4.0.",
    slots: [
      { id: "summary", label: "Cancer Overview & Mouse Organ Metastasis (MetMap 500)" },
      { id: "primary", label: "CRISPR Dependency Map (DepMap 26Q1)" },
      { id: "secondary", label: "Predicted Drug Sensitivity (GDSC2 v8.5)" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p4-metastasis-tropism" },
      { slot: "primary", featureId: "p4-dependency-map" },
      { slot: "secondary", featureId: "p4-drug-heatmap" },
    ],
  });
})();
