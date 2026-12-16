(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p3_trajectory_forecaster/prototype.js.");
  }

  CME.registerPrototype({
    id: "p3_trajectory_forecaster",
    shortLabel: "Culture & Timelines",
    name: "Culture Outcomes & Timelines",
    tagline:
      "How cancer cells from patients are grown in a lab: how often each way of growing them (culture format) works, what goes into the nutrient liquid they grow in (growth media), and an example timeline of one model's milestones. This is lab information, not patient outcomes or medical advice.",
    layout: "stacked",
    // Real catalog and recipe data come first; the timeline opens on fictional example data.
    slots: [
      { id: "summary", label: "Culture outcomes by format" },
      { id: "secondary", label: "Growth media recipes" },
      { id: "primary", label: "Example timeline of one model" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p3-culture-outcomes" },
      { slot: "secondary", featureId: "p3-media-recommender" },
      { slot: "primary", featureId: "p3-svg-timeline" },
    ],
    evidenceDisclaimer:
      "Culture outcomes come from checked catalog records of cultures grown directly from patient tissue (650 records, July 28, 2026 snapshot). The percentage uses only the 553 records with a final result, and it cannot tell you the chance of success when starting from fresh tissue. Growth media recipes come from 24 public lab recipe sheets (SOPs, 186 recipe lines). Which medium was used is tangled up with which tumour type was grown, so the recipes alone do not show which medium works better. The timeline opens with three fictional example models (DEMO-EWING-01, DEMO-MB-02, DEMO-RMS-03) and keeps lab observations, workflow records and public releases on separate rows. A timeline you import or edit stays in this browser. This is lab information, not patient outcomes or medical advice.",
  });
})();
