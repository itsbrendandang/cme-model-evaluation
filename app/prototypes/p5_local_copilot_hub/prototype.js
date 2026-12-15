(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p5_local_copilot_hub/prototype.js.");
  }

  CME.registerPrototype({
    id: "p5_local_copilot_hub",
    shortLabel: "Ask & Overview",
    name: "Ask & Overview",
    tagline: "Ask a question about patient-derived cancer models. Every answer is built from the open datasets bundled with this page and links back to its source.",
    layout: "stacked",
    evidenceDisclaimer:
      "Answers are assembled in your browser from the bundled open datasets; nothing is sent over the network. Measured facts, computer predictions and known gaps are kept apart. Drug-sensitivity scores are predictions from a model trained on GDSC2 (release 8.5) cell-line data. They are not laboratory results for these models and not treatment advice.",
    slots: [
      { id: "summary", label: "Data at a glance" },
      { id: "primary", label: "Ask the data" },
    ],
    defaultFeatures: [
      { slot: "summary", featureId: "p5-tool-trace-inspector" },
      { slot: "primary", featureId: "p5-local-query-copilot" },
    ],
  });
})();
