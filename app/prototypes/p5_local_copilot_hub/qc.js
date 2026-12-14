(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.qc) {
    throw new Error("core/registry.js and core/qc_engine.js must load before p5_local_copilot_hub/qc.js.");
  }

  const { pass, warn, fail } = CME.qc;

  CME.registerQCCheck({
    id: "qc-p5-zero-external-calls",
    scope: "p5_local_copilot_hub",
    category: "Privacy & Telemetry",
    title: "Local telemetry confirms zero external network calls",
    run({ data }) {
      if (!data || typeof data.getTelemetry !== "function") {
        return fail("data.getTelemetry() is missing from loaded CME data store.");
      }
      if (typeof data.recordQuery !== "function") {
        return fail("data.recordQuery() is missing from loaded CME data store.");
      }
      if (typeof data.subscribeTelemetry !== "function") {
        return fail("data.subscribeTelemetry() is missing from loaded CME data store.");
      }

      const t = data.getTelemetry();
      if (!t || typeof t !== "object") {
        return fail("data.getTelemetry() returned an invalid value.");
      }
      if (t.externalCalls !== 0) {
        return fail(`Expected externalCalls === 0, got ${t.externalCalls}.`);
      }
      if (!Array.isArray(t.queries)) {
        return fail("Expected telemetry.queries to be an array.");
      }
      if (t.queries.some((q) => q && q.external === true)) {
        return fail("Found telemetry query entry marked external: true.");
      }

      let callbackInvocations = 0;
      const unsub = data.subscribeTelemetry(() => {
        callbackInvocations += 1;
      });
      if (typeof unsub !== "function") {
        return fail("data.subscribeTelemetry() must return an unsubscribe function.");
      }
      unsub();
      unsub();

      const tAfter = data.getTelemetry();
      if (
        !tAfter ||
        tAfter.externalCalls !== 0 ||
        tAfter.queryCount !== t.queryCount ||
        tAfter.queries.length !== t.queries.length ||
        callbackInvocations !== 0
      ) {
        return fail("subscribeTelemetry() / unsubscribe produced unexpected side effects.");
      }

      return pass(
        `External network calls: ${t.externalCalls} · ${t.queryCount} local queries traced (${t.totalRowsScanned ?? 0} rows scanned); subscribeTelemetry unsubscribes cleanly.`,
        {
          externalCalls: t.externalCalls,
          queryCount: t.queryCount,
          totalRowsScanned: t.totalRowsScanned ?? 0,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p5-literature-schema-v1",
    scope: "p5_local_copilot_hub",
    category: "Literature Schema",
    title: "Preloaded literature example satisfies version-1 review JSON schema",
    run({ data }) {
      if (!data || typeof data.cloneExampleReview !== "function") {
        return fail("data.cloneExampleReview() is missing from loaded CME data store.");
      }

      const cloneA = data.cloneExampleReview();
      const cloneB = data.cloneExampleReview();
      if (!cloneA || typeof cloneA !== "object" || !cloneB || typeof cloneB !== "object") {
        return fail("cloneExampleReview() did not return an object.");
      }
      if (cloneA === cloneB) {
        return fail("cloneExampleReview() returned shared object references across calls.");
      }

      cloneA.__qcProbeRoot = true;
      if (Array.isArray(cloneA.papers) && cloneA.papers[0] && typeof cloneA.papers[0] === "object") {
        cloneA.papers[0].__qcProbePaper = true;
        if (cloneA.papers[0].assessment && typeof cloneA.papers[0].assessment === "object") {
          cloneA.papers[0].assessment.__qcProbeAssessment = true;
        }
      }

      if (
        Object.hasOwn(cloneB, "__qcProbeRoot") ||
        (Array.isArray(cloneB.papers) &&
          cloneB.papers[0] &&
          (Object.hasOwn(cloneB.papers[0], "__qcProbePaper") ||
            (cloneB.papers[0].assessment && Object.hasOwn(cloneB.papers[0].assessment, "__qcProbeAssessment")))) ||
        (data.exampleReview && Object.hasOwn(data.exampleReview, "__qcProbeRoot"))
      ) {
        return fail("cloneExampleReview() clones are not deeply independent.");
      }

      if (cloneB.schema_version !== 1) {
        return fail(`Expected schema_version === 1, got ${String(cloneB.schema_version)}.`);
      }
      if (cloneB.provider !== "Synthetic example") {
        return fail(`Expected provider === "Synthetic example", got ${String(cloneB.provider)}.`);
      }
      if (!Array.isArray(cloneB.papers) || cloneB.papers.length < 1) {
        return fail("Expected papers to be a non-empty array.");
      }

      let totalPassages = 0;
      for (let idx = 0; idx < cloneB.papers.length; idx++) {
        const paper = cloneB.papers[idx];
        if (!paper || typeof paper !== "object" || Array.isArray(paper)) {
          return fail(`Paper at index ${idx} is not a valid object.`);
        }
        if (!Array.isArray(paper.passages) || paper.passages.length < 1) {
          return fail(`Paper '${paper.id || idx}' must define a non-empty passages array.`);
        }
        for (let pIdx = 0; pIdx < paper.passages.length; pIdx++) {
          const passage = paper.passages[pIdx];
          if (
            !passage ||
            typeof passage !== "object" ||
            typeof passage.location !== "string" ||
            !passage.location.trim() ||
            typeof passage.text !== "string" ||
            !passage.text.trim()
          ) {
            return fail(`Paper '${paper.id || idx}' passage ${pIdx} must have non-empty location and text strings.`);
          }
          totalPassages += 1;
        }
        if (!paper.assessment || typeof paper.assessment !== "object" || Array.isArray(paper.assessment)) {
          return fail(`Paper '${paper.id || idx}' must define an assessment object.`);
        }
      }

      return pass(
        `schema_version ${cloneB.schema_version} · provider "${cloneB.provider}" · ${cloneB.papers.length} paper(s), ${totalPassages} passage(s), deep clone independence verified.`,
        {
          schemaVersion: cloneB.schema_version,
          papers: cloneB.papers.length,
          passages: totalPassages,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p5-bibliography-integrity",
    scope: "p5_local_copilot_hub",
    category: "Provenance & Citations",
    title: "77-work Dharia et al. 2021 bibliography parses with valid DOI links",
    run({ data }) {
      const rows = data?.references?.rows;
      if (!Array.isArray(rows) || rows.length !== 77) {
        return fail(`Expected 77 PedDep reference rows, got ${Array.isArray(rows) ? rows.length : 0}.`);
      }

      const seenNumbers = new Set();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !Number.isInteger(row.number) || row.number < 1 || row.number > 77) {
          return fail(`Reference row ${i} has invalid journal number '${row?.number}'.`);
        }
        if (seenNumbers.has(row.number)) {
          return fail(`Duplicate journal number ${row.number} in bibliography.`);
        }
        seenNumbers.add(row.number);

        if (typeof row.citation !== "string" || !row.citation.trim()) {
          return fail(`Reference #${row.number} has an empty citation.`);
        }
        if (typeof row.pmc !== "string" || !row.pmc.trim()) {
          return fail(`Reference #${row.number} has an empty PMC index.`);
        }
        if (
          typeof row.url !== "string" ||
          !row.url.startsWith("https://doi.org/") ||
          row.url.length <= "https://doi.org/".length
        ) {
          return fail(`Reference #${row.number} has invalid DOI URL '${row.url}'.`);
        }
      }

      if (seenNumbers.size !== 77) {
        return fail(`Expected contiguous journal numbers 1..77, got ${seenNumbers.size} distinct numbers.`);
      }

      return pass(
        "77 / 77 Dharia et al. 2021 references parsed with contiguous numbers 1..77, non-empty citations & PMC numbers, and https://doi.org/ links.",
        {
          references: rows.length,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p5-citation-separation",
    scope: "p5_local_copilot_hub",
    category: "Evidence Separation",
    title: "Local evidence copilot separates verified facts, GDSC2 predictions, and evidence gaps",
    run({ data }) {
      const feat = CME.getFeature("p5-local-query-copilot");
      if (typeof document === "undefined") {
        if (!feat || typeof feat.validate !== "function") {
          return fail("Feature 'p5-local-query-copilot' or its validate(ctx) hook is not registered.");
        }
        const res = feat.validate({ data, state: CME.state });
        if (res && res.ok === false) {
          return fail(res.reason || "p5-local-query-copilot headless validation failed.");
        }
        return pass(res?.reason || "p5-local-query-copilot validated in headless mode (document unavailable).");
      }

      if (!feat) {
        return fail("Feature 'p5-local-query-copilot' is not registered.");
      }

      const host = CME.ui.el("div");
      const scratch = CME.ui.el(
        "div",
        {
          style: "position:absolute;left:-99999px;top:-99999px;width:960px;",
          ariaHidden: "true",
        },
        host
      );
      document.body.appendChild(scratch);

      let handle = null;
      try {
        handle = CME.mountFeature("p5-local-query-copilot", host, {
          prototypeId: "p5_local_copilot_hub",
          variant: "guided-synthesis",
          data,
          sandbox: true,
        });

        if (handle.status !== "ok") {
          return fail(`p5-local-query-copilot mount failed: ${handle.error?.message || "unknown error"}`);
        }

        const verifiedEl = host.querySelector('[data-evidence-tier="verified"]');
        const predictedEl = host.querySelector('[data-evidence-tier="predicted"]');
        const gapEl = host.querySelector('[data-evidence-tier="gap"]');

        if (!verifiedEl || !predictedEl || !gapEl) {
          return fail(
            `Missing evidence tier element(s): verified=${Boolean(verifiedEl)}, predicted=${Boolean(predictedEl)}, gap=${Boolean(gapEl)}.`
          );
        }

        if (new Set([verifiedEl, predictedEl, gapEl]).size !== 3) {
          return fail("Evidence tiers must render into 3 distinct DOM elements.");
        }
        if (
          verifiedEl.contains(predictedEl) ||
          verifiedEl.contains(gapEl) ||
          predictedEl.contains(verifiedEl) ||
          predictedEl.contains(gapEl) ||
          gapEl.contains(verifiedEl) ||
          gapEl.contains(predictedEl)
        ) {
          return fail("Evidence tier containers must not be nested inside one another.");
        }

        const verifiedText = verifiedEl.textContent || "";
        const predictedText = predictedEl.textContent || "";
        const gapText = gapEl.textContent || "";

        if (!/(?:\b462\b|83\.5%)/.test(verifiedText) || !/(?:TC-71|DSMZ\s+ACC\s+516)/i.test(verifiedText)) {
          return fail("Verified tier section is missing grounded cohort/catalog facts (462 / 83.5% and TC-71 / DSMZ ACC 516).");
        }
        if (!/GDSC2/i.test(predictedText) || !/(?:not\s+(?:for\s+|a\s+)?clinical|non-?clinical)/i.test(predictedText)) {
          return fail("Predicted tier section must reference GDSC2 and include a non-clinical caveat.");
        }
        if (
          !/\b81\b/.test(gapText) ||
          !/unchecked/i.test(gapText) ||
          !/(?:20Q1|\b3\b[^.\n]*unmapped|unmapped[^.\n]*\b3\b)/i.test(gapText)
        ) {
          return fail("Gap tier section must reference 81 unchecked listings and 20Q1 / 3 unmapped lines.");
        }

        handle.unmount();
        handle = null;

        const leakedNodes = host.childNodes.length;
        if (leakedNodes !== 0) {
          return fail(`Expected 0 DOM nodes in host after unmount(), found ${leakedNodes}.`);
        }

        return pass(
          "Verified facts (462 / 83.5%, TC-71 / DSMZ ACC 516), GDSC2 predictions (non-clinical caveat), and gaps (81 unchecked, 20Q1 / 3 unmapped) render in 3 separate tier nodes and unmount with 0 leaks.",
          {
            tiers: 3,
            leakedNodes,
          }
        );
      } finally {
        if (handle) {
          try {
            handle.unmount();
          } catch {
            // Ensure scratch container cleanup always completes.
          }
        }
        scratch.remove();
      }
    },
  });
})();
