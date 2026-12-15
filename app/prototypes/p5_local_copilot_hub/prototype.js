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
    layout: "stacked",
    evidenceDisclaimer:
      "100% local deterministic synthesis (External network calls: 0). Verified catalog & cohort facts, GDSC2 v8.5 in-silico predictions (not clinical advice), and known cohort evidence gaps are strictly separated.",
    slots: [
      { id: "summary", label: "Platform Snapshot & Bibliography" },
      { id: "primary", label: "Local Evidence Copilot" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p5-tool-trace-inspector" },
      { slot: "primary", featureId: "p5-local-query-copilot" },
    ],
  });
})();
