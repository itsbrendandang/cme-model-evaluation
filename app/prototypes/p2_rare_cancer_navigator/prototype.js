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
      "Plain-language summary of what lab models measured, what drug screens predicted, and questions for your care team.",
    audience: "Patients, families & translational advocates",
    layout: "stacked",
    evidenceDisclaimer:
      "Research Evidence — Not Medical Advice: Summarizes published pediatric cancer cell-line and mouse model studies (Dharia et al. 2021, MetMap 500, GDSC2). Laboratory measurements and computational drug predictions do not diagnose cancer, predict individual outcomes, or recommend treatment. Always consult a qualified oncologist.",
    slots: [
      { id: "summary", label: "Diagnosis Overview" },
      { id: "primary", label: "Measured vs Predicted Evidence" },
      { id: "secondary", label: "Oncologist Discussion Brief" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p2-diagnosis-summary", variant: "plain-language" },
      { slot: "primary", featureId: "p2-evidence-explainer", variant: "layered-cards" },
      { slot: "secondary", featureId: "p2-oncologist-brief", variant: "guided-questions" },
    ],
  });
})();
