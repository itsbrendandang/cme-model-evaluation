(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p1_audit_workbench/prototype.js.");
  }

  CME.registerPrototype({
    id: "p1_audit_workbench",
    shortLabel: "Cell line review",
    name: "Childhood Cancer Cell Line Review",
    tagline: "Check what is known about 82 lab-grown childhood cancer cell lines before a lab relies on them. PedDep 2021 is Dharia et al.'s 2021 study of these cell lines. See what researchers measured, which lines match DepMap, and which cell bank listings were checked.",
    layout: "stacked",
    evidenceDisclaimer:
      "A cancer model (cell line) is cancer cells taken from a patient and kept growing in a lab so researchers can study them. These records describe lab cell lines, not patients, and this page is not medical advice. DepMap is a public database of gene-switching experiments on about 1,200 cancer cell lines; 26Q1 is its early-2026 release. A DepMap ID (ACH-…) is that database's catalogue number for a cell line. A cell bank catalog listing was checked for one model only (TC-71 at DSMZ, cell bank catalog code ACC 516, on 2026-12-13); this does not confirm that cells are in stock or how long delivery will take. The other 81 models have not been checked. Growth results are not recorded for individual PedDep models. The separate culture-growth figure comes from another catalog (July 28, 2026 snapshot). Drug scores are computer estimates for a cancer type, not tests on these models or patients.",
    slots: [
      { id: "summary", label: "Evidence summary" },
      { id: "primary", label: "Cell line list and details" },
      { id: "secondary", label: "Shortlist, checks and export" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p1-coverage-cards" },
      { slot: "primary", featureId: "p1-roster-shortlist" },
      { slot: "secondary", featureId: "p1-evidence-exporter" },
    ],
  });
})();
