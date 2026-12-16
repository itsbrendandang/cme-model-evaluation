(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerPrototype !== "function") {
    throw new Error("core/registry.js must load before p6_connection_map/prototype.js.");
  }

  CME.registerPrototype({
    id: "p6_connection_map",
    shortLabel: "Connection Map",
    name: "Connection Map",
    tagline: "See which cancer types look alike in how a computer model expects them to respond to drugs, and which drugs link them. Pick a cancer, a drug, or the gene a drug acts on to follow the connections.",
    layout: "stacked",
    evidenceDisclaimer: "Every line on this map comes from computer estimates of how drugs affect lab-grown cancer cells (a model trained on GDSC2 v8.5 lab tests; 24 cancer types, 25 drugs). A drug counts as a predicted hit when its score is below −1. The map does not use any patient's own tumour genetics, the estimates have not been tested in patients, and a link between two cancers does not mean a drug will work for either. Nothing here is medical advice.",
    slots: [
      { id: "primary", label: "How cancer types connect through predicted drug effects" },
    ],
    defaultFeatures: [
      { slot: "primary", featureId: "p6-connection-graph" },
    ],
  });
})();
