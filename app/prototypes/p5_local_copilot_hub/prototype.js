(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p5_local_copilot_hub/prototype.js.");
  }

  CME.registerPrototype({
    id: "p5_local_copilot_hub",
    shortLabel: "Search",
    name: "Search the Cancer Models",
    tagline: "Ask a question or search cell lines, cancer types, growth media, and drug estimates built from the bundled public data.",
    layout: "stacked",
    evidenceDisclaimer:
      "Your browser builds every answer from public research data saved on this page, and nothing leaves your device. Measured lab facts, computer estimates, and what is still unknown are kept separate. Predicted drug scores come from a computer model trained on earlier lab-dish tests (GDSC2, release 8.5) — they have not been tested in the lab on these models or in patients. Everything here comes from lab-grown cells or mice, not patients, and is not medical advice.",
    slots: [
      { id: "primary", label: "Search the datasets" },
      { id: "summary", label: "Dataset coverage and citations" },
    ],
    defaultFeatures: [
      { slot: "primary", featureId: "p5-local-query-copilot" },
      { slot: "summary", featureId: "p5-tool-trace-inspector" },
    ],
  });
})();
