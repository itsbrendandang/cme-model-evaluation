(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p2_rare_cancer_navigator/prototype.js.");
  }

  CME.registerPrototype({
    id: "p2_rare_cancer_navigator",
    shortLabel: "Patient Guide",
    name: "Patient & Family Evidence Guide",
    tagline:
      "See what lab studies measured for a cancer type, what a computer estimate suggests, and what is still unknown. At the end, build a list of questions for your cancer doctor (oncologist).",
    layout: "stacked",
    evidenceDisclaimer:
      "Research information, not medical advice. This guide summarizes published lab studies on cancer cells grown in dishes and in mice (PedDep 2021, Dharia et al.; MetMap 500, Jin et al. 2020) and computer estimates based on a public lab drug-testing database (GDSC2, Genomics of Drug Sensitivity in Cancer). Lab tests and computer estimates cannot diagnose cancer, predict how a person will do, or recommend treatment. Always talk with a qualified cancer doctor (oncologist).",
    slots: [
      { id: "summary", label: "At a Glance" },
      { id: "primary", label: "What the Evidence Means" },
      { id: "secondary", label: "Questions for Your Cancer Doctor" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p2-diagnosis-summary" },
      { slot: "primary", featureId: "p2-evidence-explainer" },
      { slot: "secondary", featureId: "p2-oncologist-brief" },
    ],
  });
})();
