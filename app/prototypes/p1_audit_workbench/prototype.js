(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p1_audit_workbench/prototype.js.");
  }

  CME.registerPrototype({
    id: "p1_audit_workbench",
    shortLabel: "Cohort Audit",
    name: "Pediatric Cohort Audit",
    tagline: "The 82 pediatric cancer cell lines screened by Dharia et al. (2021), known as PedDep 2021: what has been measured, what matches current DepMap data, and which repository listings have been checked.",
    layout: "stacked",
    evidenceDisclaimer:
      "These records describe published laboratory cell lines, not patients, and are not treatment advice. A repository listing has been checked for one model only (TC-71, DSMZ ACC 516, on 2026-12-13); its stock and delivery time are unconfirmed, and the other 81 models have not been checked. Growth outcomes are not recorded for individual PedDep models; the culture-expansion figure comes from a separate patient-derived model catalog (July 28, 2026 snapshot). Predicted drug scores are estimates for a cancer type, not measurements on a model.",
    slots: [
      { id: "summary", label: "Coverage Summary" },
      { id: "primary", label: "Roster & Evidence Inspector" },
      { id: "secondary", label: "Shortlist & Audit Export" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p1-coverage-cards" },
      { slot: "primary", featureId: "p1-roster-shortlist" },
      { slot: "secondary", featureId: "p1-evidence-exporter" },
    ],
  });
})();
