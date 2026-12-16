(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p8_resources/prototype.js.");
  }

  CME.registerPrototype({
    id: "p8_resources",
    shortLabel: "Sources & Methodology",
    name: "Data Sources & Methodology",
    tagline:
      "Every public dataset included in this offline workspace, how each summary number is calculated, and what the data cannot tell you.",
    layout: "stacked",
    evidenceDisclaimer:
      "Only aggregate summaries and public-source tables are committed to this repository and bundled into the browser. Raw DepMap downloads, private notes, and credentials remain outside the bundle. Research use only — not medical advice.",
    slots: [
      { id: "primary", label: "Bundled public data sources" },
      { id: "secondary", label: "Methodology and evidence limits" },
    ],
    defaultFeatures: [
      { slot: "primary", featureId: "p8-data-sources" },
      { slot: "secondary", featureId: "p8-methodology" },
    ],
  });
})();
