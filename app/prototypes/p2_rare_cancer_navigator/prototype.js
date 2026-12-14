(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p2_rare_cancer_navigator/prototype.js.");
  }

  CME.registerPrototype({
    id: "p2_rare_cancer_navigator",
    shortLabel: "P2 Family Navigator",
    name: "Rare Cancer Patient & Family Evidence Navigator",
    tagline:
      "Plain-language navigator helping patients, families, and advocates understand what published lab models measured, what computer screens predicted, and what questions to bring to an oncologist.",
    audience: "Patients, families & translational advocates",
    layout: "two-column",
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
