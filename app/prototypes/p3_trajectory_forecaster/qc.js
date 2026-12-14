(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerQCCheck !== "function" || !CME.qc) {
    throw new Error("core/registry.js and core/qc_engine.js must load before p3_trajectory_forecaster/qc.js.");
  }

  const { pass, warn, fail } = CME.qc;

  CME.registerQCCheck({
    id: "qc-p3-culture-denominator",
    scope: "p3_trajectory_forecaster",
    category: "Data Integrity",
    title: "Direct-patient culture denominator reconciles (462 / 553 = 83.5%, 650 records)",
    run({ data }) {
      const overall = data?.formats?.overall;
      const culture = data?.audit?.culture;
      const rows = data?.formats?.rows;

      if (!overall || !culture || !Array.isArray(rows) || !rows.length) {
        return fail("Missing formats.overall, formats.rows, or audit.culture dataset.");
      }

      const expected = {
        complete: 462,
        known: 553,
        unresolved: 97,
        records: 650,
        uniqueModels: 486,
        snapshot: "July 28, 2026",
      };

      for (const [key, val] of Object.entries(expected)) {
        if (culture[key] !== val) {
          return fail(`audit.culture.${key} expected ${JSON.stringify(val)}, got ${JSON.stringify(culture[key])}.`);
        }
        if (overall[key] !== val) {
          return fail(`formats.overall.${key} expected ${JSON.stringify(val)}, got ${JSON.stringify(overall[key])}.`);
        }
      }

      if (overall.completion !== "83.5%" || overall.completionPct !== 83.5) {
        return fail(`formats.overall completion mismatch: ${overall.completion} (${overall.completionPct}).`);
      }

      for (const row of rows) {
        if (
          !Number.isFinite(row.complete) ||
          !Number.isFinite(row.known) ||
          !Number.isFinite(row.unresolved) ||
          !Number.isFinite(row.records) ||
          !Number.isFinite(row.outcomeFlags)
        ) {
          return fail(`Non-finite numeric value in formats row '${row.lineage} / ${row.format}'.`);
        }
        if (row.complete < 0 || row.known < 0 || row.unresolved < 0 || row.records < 0) {
          return fail(`Negative count in formats row '${row.lineage} / ${row.format}'.`);
        }
        if (row.complete > row.known) {
          return fail(`Complete exceeds known in '${row.lineage} / ${row.format}': ${row.complete} > ${row.known}.`);
        }
        if (row.known + row.unresolved !== row.records) {
          return fail(
            `known + unresolved !== records in '${row.lineage} / ${row.format}': ${row.known} + ${row.unresolved} !== ${row.records}.`
          );
        }
        if (row.known > 0 && (!Number.isFinite(row.completionPct) || !String(row.completion || "").endsWith("%"))) {
          return fail(`Missing percentage completion for known>0 row '${row.lineage} / ${row.format}'.`);
        }
        if (row.known === 0 && row.completionPct !== null) {
          return fail(`Expected null completionPct for known===0 row '${row.lineage} / ${row.format}'.`);
        }
      }

      const smallSampleRows = rows.filter((r) => r.known < 5);
      const flaggedRows = rows.filter((r) => r.outcomeFlags > 0);
      if (!smallSampleRows.length) {
        return fail("Expected non-empty small-sample rows (known < 5) in formats.rows.");
      }
      if (!flaggedRows.length) {
        return fail("Expected non-empty flagged rows (outcomeFlags > 0) in formats.rows.");
      }

      return pass(
        `462 / 553 known completed (83.5%) across 650 records & 486 unique IDs (${expected.snapshot}); ${rows.length} rollup rows, ${smallSampleRows.length} small-sample (<5 known), ${flaggedRows.length} flagged.`,
        {
          rows: rows.length,
          complete: overall.complete,
          known: overall.known,
          unresolved: overall.unresolved,
          records: overall.records,
          uniqueModels: overall.uniqueModels,
          smallSampleRows: smallSampleRows.length,
          flaggedRows: flaggedRows.length,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p3-media-integrity",
    scope: "p3_trajectory_forecaster",
    category: "Data Integrity",
    title: "24-medium matrix (87 ingredients) and 186 SOP recipe lines reconcile",
    run({ data }) {
      const matrix = data?.mediaMatrix;
      const comp = data?.mediaComposition;

      if (!matrix || !comp || !Array.isArray(matrix.rows) || !Array.isArray(matrix.ingredients) || !Array.isArray(comp.rows)) {
        return fail("Missing mediaMatrix or mediaComposition datasets.");
      }
      if (matrix.rows.length !== 24) {
        return fail(`Expected 24 rows in mediaMatrix, got ${matrix.rows.length}.`);
      }
      if (matrix.ingredients.length !== 87) {
        return fail(`Expected 87 ingredients in mediaMatrix, got ${matrix.ingredients.length}.`);
      }
      if (comp.rows.length !== 186) {
        return fail(`Expected 186 composition rows in mediaComposition, got ${comp.rows.length}.`);
      }
      if (!(comp.byMedium instanceof Map)) {
        return fail("mediaComposition.byMedium must be a Map.");
      }

      const missingMedia = [];
      for (const medium of matrix.media || []) {
        const lines = comp.byMedium.get(medium);
        if (!Array.isArray(lines) || lines.length < 1) {
          missingMedia.push(medium);
        }
      }
      if (missingMedia.length) {
        return fail(`Media present in matrix but missing recipe rows in mediaComposition: ${missingMedia.join(", ")}.`);
      }

      const invalidRows = [];
      for (let i = 0; i < comp.rows.length; i++) {
        const row = comp.rows[i];
        if (
          !row ||
          !String(row.medium || "").trim() ||
          !String(row.sop || "").trim() ||
          !String(row.reagent || "").trim() ||
          !String(row.type || "").trim()
        ) {
          invalidRows.push(i + 1);
        }
      }
      if (invalidRows.length) {
        return fail(`mediaComposition rows missing medium/sop/reagent/type at lines: ${invalidRows.slice(0, 5).join(", ")}.`);
      }

      return pass(
        `24 media × 87 presence ingredients verified; all 24 media matched in 186 non-empty SOP composition lines.`,
        {
          mediaCount: matrix.rows.length,
          ingredientCount: matrix.ingredients.length,
          recipeLines: comp.rows.length,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p3-timeline-tracks-and-disclaimer",
    scope: "p3_trajectory_forecaster",
    category: "Domain & Evidence",
    title: "Timeline renders fictional cohort disclaimer, 3 date-basis tracks, and 3 demo models",
    run({ data, registry }) {
      if (typeof document === "undefined" || !document.body) {
        return warn("Document unavailable; timeline DOM track check skipped.");
      }
      const reg = registry || CME;
      if (!reg.getFeature("p3-svg-timeline")) {
        return fail("Feature 'p3-svg-timeline' is not registered.");
      }

      const scratch = CME.ui.el("div", {
        style: "position:absolute;left:-99999px;top:-99999px;width:960px;",
        ariaHidden: "true",
      });
      document.body.appendChild(scratch);

      const expectedModels = ["DEMO-EWING-01", "DEMO-MB-02", "DEMO-RMS-03"];
      const expectedTracks = ["observation", "workflow", "release"];
      const problems = [];

      try {
        for (const variant of ["svg-axis", "audit-list"]) {
          const host = CME.ui.el("div");
          scratch.appendChild(host);
          const handle = reg.mountFeature("p3-svg-timeline", host, {
            prototypeId: "p3_trajectory_forecaster",
            variant,
            data,
            sandbox: true,
          });

          try {
            if (handle.status !== "ok") {
              problems.push(`${variant}: mount failed (${handle.error?.message || "unknown error"})`);
              continue;
            }

            const text = host.textContent || "";
            if (!/fictional illustrative cohort/i.test(text)) {
              problems.push(`${variant}: missing 'Fictional illustrative cohort' disclaimer`);
            }

            const trackNodes = expectedTracks.map((t) => host.querySelector(`[data-track="${t}"]`));
            const missingTracks = expectedTracks.filter((_, idx) => !trackNodes[idx]);
            if (missingTracks.length) {
              problems.push(`${variant}: missing track element(s) for ${missingTracks.join(", ")}`);
            } else if (new Set(trackNodes).size !== expectedTracks.length) {
              problems.push(`${variant}: date-basis tracks must be rendered as 3 separate DOM elements`);
            }

            const selects = Array.from(host.querySelectorAll("select"));
            const hasDemoSelect = selects.some((sel) => {
              const vals = new Set(Array.from(sel.options || []).map((opt) => opt.value));
              return expectedModels.every((id) => vals.has(id));
            });
            if (!hasDemoSelect) {
              problems.push(`${variant}: model <select> missing one or more demo models (${expectedModels.join(", ")})`);
            }
          } finally {
            handle.unmount();
            if (host.childNodes.length !== 0) {
              problems.push(`${variant}: leaked ${host.childNodes.length} DOM nodes after unmount`);
            }
            host.remove();
          }
        }
      } finally {
        scratch.remove();
      }

      if (problems.length) {
        return fail(problems.join(" | "), { problems });
      }
      return pass(
        "Mounted 'svg-axis' and 'audit-list' in sandbox: fictional cohort disclaimer, 3 separate date-basis tracks, 3 demo models, and 0-leak unmount verified.",
        { variantsChecked: 2, tracks: expectedTracks, demoModels: expectedModels }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p3-contract-and-slots",
    scope: "p3_trajectory_forecaster",
    category: "Modularity",
    title: "Prototype 3 registers two-column layout, 3 slots, and 3 multi-variant default features",
    run({ registry }) {
      const reg = registry || CME;
      const proto = reg.getPrototype("p3_trajectory_forecaster");
      if (!proto) {
        return fail("Prototype 'p3_trajectory_forecaster' is not registered.");
      }
      if (proto.layout !== "two-column") {
        return fail(`Expected layout 'two-column', got '${proto.layout}'.`);
      }

      const expectedSlots = ["summary", "primary", "secondary"];
      const actualSlots = (proto.slots || []).map((s) => s.id);
      if (
        actualSlots.length !== expectedSlots.length ||
        expectedSlots.some((id, idx) => actualSlots[idx] !== id)
      ) {
        return fail(`Expected slots [${expectedSlots.join(", ")}], got [${actualSlots.join(", ")}].`);
      }

      const expectedDefaults = [
        { slot: "summary", featureId: "p3-culture-outcomes" },
        { slot: "primary", featureId: "p3-svg-timeline" },
        { slot: "secondary", featureId: "p3-media-recommender" },
      ];

      for (const spec of expectedDefaults) {
        const df = (proto.defaultFeatures || []).find(
          (item) => item.slot === spec.slot && item.featureId === spec.featureId
        );
        if (!df) {
          return fail(`defaultFeatures missing { slot: '${spec.slot}', featureId: '${spec.featureId}' }.`);
        }
        const feat = reg.getFeature(spec.featureId);
        if (!feat) {
          return fail(`Default feature '${spec.featureId}' is not registered.`);
        }
        if (!Array.isArray(feat.variants) || feat.variants.length < 2) {
          return fail(`Feature '${spec.featureId}' must define >=2 variants.`);
        }
        if (df.variant && !feat.variants.some((v) => v.id === df.variant)) {
          return fail(`Default variant '${df.variant}' is not listed on feature '${spec.featureId}'.`);
        }
      }

      return pass(
        `Prototype 'p3_trajectory_forecaster' verified: layout='two-column', slots=[${actualSlots.join(", ")}], 3 multi-variant default features registered.`,
        {
          layout: proto.layout,
          slots: actualSlots,
          defaultFeatures: expectedDefaults.map((d) => d.featureId),
        }
      );
    },
  });
})();
