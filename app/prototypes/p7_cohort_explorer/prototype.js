(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p7_cohort_explorer/prototype.js.");
  }

  CME.registerPrototype({
    id: "p7_cohort_explorer",
    shortLabel: "Cancer Types & Comparison",
    name: "Cancer Types & Model Comparison",
    tagline:
      "Compare dataset coverage across every cancer type in the bundle and inspect shortlisted cell lines side by side, keeping missing measurements distinct from negative findings.",
    layout: "stacked",
    evidenceDisclaimer:
      "Coverage and comparison views combine public cell-line counts (PedDep 2021, DepMap 26Q1), animal experiments (MetMap 500), and computer estimates (GDSC2 v8.5). Sources answer different biological questions and use different naming conventions; a missing group is never a zero or a negative result. Laboratory data and model estimates only — not patient outcomes or medical advice.",
    slots: [
      { id: "primary", label: "Cancer types across datasets" },
      { id: "secondary", label: "Shortlisted cell line comparison" },
    ],
    defaultFeatures: [
      { slot: "primary", featureId: "p7-cancer-types" },
      { slot: "secondary", featureId: "p7-comparison" },
    ],
  });
})();
