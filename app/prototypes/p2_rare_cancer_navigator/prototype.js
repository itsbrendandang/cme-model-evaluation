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
      "A plain-language summary of what laboratory research on a cancer type has measured, what a computer model has predicted, and what is still unknown, with questions to bring to your care team.",
    layout: "stacked",
    evidenceDisclaimer:
      "Research information, not medical advice. This guide summarizes published laboratory studies of cancer cell lines (Dharia et al. 2021; MetMap 500, Jin et al. 2020) and predictions from a computer model trained on GDSC2 drug-testing data. Laboratory measurements and computer predictions do not diagnose cancer, predict how an individual will do, or recommend treatment. Always talk with a qualified oncologist.",
    slots: [
      { id: "summary", label: "At a Glance" },
      { id: "primary", label: "What the Evidence Means" },
      { id: "secondary", label: "Oncologist Discussion Brief" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p2-diagnosis-summary" },
      { slot: "primary", featureId: "p2-evidence-explainer" },
      { slot: "secondary", featureId: "p2-oncologist-brief" },
    ],
  });
})();
