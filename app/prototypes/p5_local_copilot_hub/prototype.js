(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p5_local_copilot_hub/prototype.js.");
  }

  CME.registerPrototype({
    id: "p5_local_copilot_hub",
    shortLabel: "Ask & Overview",
    name: "Cancer Model Evaluation",
    tagline: "Query local cancer model evidence and trace it to the source.",
    audience: "Translational researchers & privacy-conscious users",
    layout: "stacked",
    evidenceDisclaimer:
      "100% local deterministic synthesis (External network calls: 0). Verified catalog & cohort facts, GDSC2 v8.5 in-silico predictions (not clinical advice), and known cohort evidence gaps are strictly separated. Candidate literature assessments (including the preloaded Synthetic example) require human passage review before export.",
    slots: [
      { id: "summary", label: "Local Telemetry & Bibliography" },
      { id: "primary", label: "Local Evidence Copilot" },
      { id: "secondary", label: "Literature Verification Queue" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p5-tool-trace-inspector", variant: "live-trace" },
      { slot: "primary", featureId: "p5-local-query-copilot", variant: "guided-synthesis" },
      { slot: "secondary", featureId: "p5-literature-verifier", variant: "passage-split" },
    ],
  });
})();
