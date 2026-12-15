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
      "How patient-derived cancer models are grown: how often each culture format reaches full expansion, what goes into the growth media, and how one model's milestones are documented.",
    layout: "stacked",
    // Real catalog and recipe data come first; the timeline opens on fictional example data.
    slots: [
      { id: "summary", label: "Culture outcomes by format" },
      { id: "secondary", label: "Growth media recipes" },
      { id: "primary", label: "Model derivation timeline" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p3-culture-outcomes" },
      { slot: "secondary", featureId: "p3-media-recommender" },
      { slot: "primary", featureId: "p3-svg-timeline" },
    ],
    evidenceDisclaimer:
      "Culture outcomes are verified catalog records of cultures grown directly from patient tissue (650 records, July 28, 2026 snapshot). The rate uses only the 553 records with a final outcome and cannot estimate the chance of success when starting from fresh tissue. Media recipes come from 24 public SOP sheets (186 recipe lines); the choice of medium is confounded with tumor type, so recipes alone do not show which medium works better. The timeline opens with three fictional example models (DEMO-EWING-01, DEMO-MB-02, DEMO-RMS-03) and keeps lab observations, workflow records and public releases on separate rows; a timeline you import or edit stays in this browser.",
  });
})();
