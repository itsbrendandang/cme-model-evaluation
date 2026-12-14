(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p1_audit_workbench/prototype.js.");
  }

  CME.registerPrototype({
    id: "p1_audit_workbench",
    shortLabel: "P1 Audit",
    name: "Coverage Audit & Procurement Workbench",
    tagline: "Evaluate PedDep 2021 model readiness, repository traceability, and assay gaps before oncology study procurement.",
    audience: "Biotech translational oncology",
    layout: "two-column",
    evidenceDisclaimer:
      "Scope & denominator guardrails: Only 1/82 PedDep 2021 models (TC-71, DSMZ ACC 516, checked 2026-12-13) has a verified repository listing while 81/82 are not yet checked (stock and delivery unverified). Individual PedDep growth outcomes are not recorded individually (0/82), kept separate from the direct-patient culture catalog baseline (462/553 known = 83.5%, 650 records, snapshot July 28, 2026). All 82/82 models have historical CRISPR screens (79/82 mapped in DepMap 26Q1 plus 3 archival 20Q1 models: R262, TTC642, RH18DM).",
    slots: [
      { id: "summary", label: "Coverage Summary" },
      { id: "primary", label: "Roster & Evidence Inspector" },
      { id: "secondary", label: "Shortlist & Audit Export" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p1-coverage-cards", variant: "actionable" },
      { slot: "primary", featureId: "p1-roster-shortlist", variant: "split-drawer" },
      { slot: "secondary", featureId: "p1-evidence-exporter", variant: "structured-brief" },
    ],
  });
})();
