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
      "Verified direct-patient culture completion rates, 24-medium SOP comparisons, and multi-track milestone timelines.",
    audience:
      "Lab operations & model-development leads tracking attempt timelines, culture expansion success rates, and media recipes.",
    layout: "stacked",
    slots: [
      { id: "summary", label: "Culture Expansion Baseline" },
      { id: "primary", label: "Multi-Track Milestone Timeline" },
      { id: "secondary", label: "Media & Reagent Recommender" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p3-culture-outcomes", variant: "bars-dashboard" },
      { slot: "primary", featureId: "p3-svg-timeline", variant: "svg-axis" },
      { slot: "secondary", featureId: "p3-media-recommender", variant: "recipe-compare" },
    ],
    evidenceDisclaimer:
      "Culture expansion baselines reflect verified direct-patient catalog records (462 / 553 = 83.5% known completion across 650 records, July 28, 2026 snapshot; excludes unverified samples that failed early growth), and media formulations derive from 24 public recipe SOPs (186 lines; media selection is confounded with tumor type). The timeline workspace opens with a fictional illustrative cohort (DEMO-EWING-01, DEMO-MB-02, DEMO-RMS-03) keeping lab observation, workflow ticket, and public release dates strictly separate; imported private timeline JSON stays locally in your browser.",
  });
})();
