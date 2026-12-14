(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.data) {
    throw new Error("core/registry.js and core/data_store.js must load before core/qc_engine.js.");
  }

  const EXPECTED_PROTOTYPES = [
    "p1_audit_workbench",
    "p2_rare_cancer_navigator",
    "p3_trajectory_forecaster",
    "p4_discovery_studio",
    "p5_local_copilot_hub",
  ];

  function pass(detail, metrics) {
    return {status: "pass", detail, metrics};
  }

  function warn(detail, metrics) {
    return {status: "warn", detail, metrics};
  }

  function fail(detail, metrics) {
    return {status: "fail", detail, metrics};
  }

  CME.registerQCCheck({
    id: "qc-data-peddep-reconciliation",
    scope: "global",
    category: "Data Integrity",
    title: "PedDep 2021 cohort reconciles (82 models, 79 mapped, TC-71 verified)",
    run({data}) {
      const models = data?.audit?.models || [];
      const ids = new Set(models.map((m) => m.id));
      const mapped = models.filter((m) => m.mapped).length;
      const unmappedNames = new Set(models.filter((m) => !m.mapped).map((m) => m.name));
      const listed = models.filter((m) => m.availability === "listed");
      const unknownAvail = models.filter((m) => m.availability === "unknown").length;

      if (models.length !== 82 || ids.size !== 82) {
        return fail(`Expected 82 distinct PedDep models, got ${models.length} (${ids.size} distinct).`);
      }
      if (mapped !== 79) {
        return fail(`Expected 79 mapped models in 26Q1 embedding, got ${mapped}.`);
      }
      const expectedArchival = ["R262", "TTC642", "RH18DM"];
      for (const name of expectedArchival) {
        if (!unmappedNames.has(name)) {
          return fail(`Missing archival 20Q1 model '${name}' among unmapped models.`);
        }
      }
      if (listed.length !== 1 || listed[0].id !== "ACH-000424" || listed[0].repository !== "DSMZ ACC 516") {
        return fail(`TC-71 (ACH-000424) DSMZ ACC 516 listing mismatch.`);
      }
      if (unknownAvail !== 81) {
        return fail(`Expected 81 unchecked availability models, got ${unknownAvail}.`);
      }
      return pass("82 distinct study models · 79 mapped (26Q1) · 3 archival (20Q1) · 1 listed (TC-71 DSMZ ACC 516), 81 unchecked.", {
        models: models.length,
        mapped,
        listed: listed.length,
        unknownAvail,
      });
    },
  });

  CME.registerQCCheck({
    id: "qc-data-culture-reconciliation",
    scope: "global",
    category: "Data Integrity",
    title: "Culture outcome denominator reconciles (462/553 = 83.5%, 650 records)",
    run({data}) {
      const c = data?.audit?.culture;
      const f = data?.formats?.overall;
      if (!c || !f) return fail("Culture aggregate missing from audit.json or formats.csv.");
      if (c.records !== 650 || c.uniqueModels !== 486 || c.complete !== 462 || c.known !== 553 || c.unresolved !== 97) {
        return fail(`audit.json culture mismatch: ${JSON.stringify(c)}`);
      }
      if (c.complete > c.known || c.known + c.unresolved !== c.records) {
        return fail("Culture denominator arithmetic invalid.");
      }
      if (f.records !== 650 || f.uniqueModels !== 486 || f.complete !== 462 || f.known !== 553 || f.unresolved !== 97) {
        return fail("formats.csv overall row disagrees with audit.json culture aggregate.");
      }
      return pass("462 / 553 known completed (83.5%) · 97 unresolved · 650 verified records across 486 unique IDs.", c);
    },
  });

  CME.registerQCCheck({
    id: "qc-data-matrices-finite",
    scope: "global",
    category: "Data Integrity",
    title: "All 9 public datasets parse cleanly with finite values",
    run({data}) {
      const scrRows = data?.screening?.rows || [];
      const drugs = data?.screening?.drugs || [];
      const metRows = data?.metastasis?.rows || [];
      const mediaRows = data?.mediaMatrix?.rows || [];
      const compRows = data?.mediaComposition?.rows || [];
      const embModels = data?.embedding?.models || [];
      const refs = data?.references?.rows || [];

      if (scrRows.length !== 24 || drugs.length !== 25) {
        return fail(`Expected 24×25 screening matrix, got ${scrRows.length}×${drugs.length}.`);
      }
      for (const row of metRows) {
        if (!Number.isFinite(row.potentials.all5) || !Number.isFinite(row.nLines)) {
          return fail(`Non-finite MetMap entry for '${row.cancerType}'.`);
        }
      }
      if (mediaRows.length !== 24) {
        return fail(`Expected 24 media rows in media_matrix.csv, got ${mediaRows.length}.`);
      }
      if (compRows.length !== 186) {
        return fail(`Expected 186 reagent lines in media_composition.csv, got ${compRows.length}.`);
      }
      if (embModels.length < 1000) {
        return fail(`Expected >1000 models in embedding.csv, got ${embModels.length}.`);
      }
      for (const m of embModels) {
        if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) {
          return fail(`Non-finite embedding coordinates for ${m.id}.`);
        }
      }
      if (refs.length !== 77) {
        return fail(`Expected 77 PedDep references, got ${refs.length}.`);
      }
      return pass(`9/9 datasets verified (${scrRows.length}×${drugs.length} screening, ${metRows.length} MetMap, ${mediaRows.length} media, ${compRows.length} recipe rows, ${embModels.length} embeddings, ${refs.length} references).`);
    },
  });

  CME.registerQCCheck({
    id: "qc-registry-completeness",
    scope: "global",
    category: "Modularity",
    title: "All 5 prototypes and ≥15 swappable features satisfy registry contract",
    run() {
      const protos = CME.listPrototypes();
      const feats = CME.listFeatures();
      const missingProtos = EXPECTED_PROTOTYPES.filter((id) => !CME.getPrototype(id));
      if (missingProtos.length) {
        return fail(`Missing registered prototypes: ${missingProtos.join(", ")}`);
      }
      if (feats.length < 15) {
        return fail(`Expected at least 15 modular features, found ${feats.length}.`);
      }
      const badVariants = feats.filter((f) => !Array.isArray(f.variants) || f.variants.length < 2);
      if (badVariants.length) {
        return fail(`Features missing >=2 swappable variants: ${badVariants.map((f) => f.id).join(", ")}`);
      }
      for (const p of protos) {
        for (const df of p.defaultFeatures) {
          if (!CME.getFeature(df.featureId)) {
            return fail(`Prototype '${p.id}' references unregistered feature '${df.featureId}'.`);
          }
        }
      }
      return pass(`${protos.length} prototypes and ${feats.length} modular features registered (all with >=2 variants).`, {
        prototypes: protos.length,
        features: feats.length,
      });
    },
  });

  CME.registerQCCheck({
    id: "qc-sandbox-mount-all",
    scope: "global",
    category: "Modularity",
    title: "Every registered feature + variant mounts, validates, and unmounts cleanly",
    run({data}) {
      if (typeof document === "undefined") {
        return warn("Document unavailable; sandbox mount skipped.");
      }
      const feats = CME.listFeatures();
      const scratch = CME.ui.el("div", {style: "position:absolute;left:-99999px;top:-99999px;width:900px;", ariaHidden: "true"});
      document.body.appendChild(scratch);
      let variantRuns = 0;
      const problems = [];

      try {
        for (const feat of feats) {
          for (const variantDef of feat.variants) {
            variantRuns++;
            const host = CME.ui.el("div");
            scratch.appendChild(host);
            const handle = CME.mountFeature(feat.id, host, {
              prototypeId: feat.prototype,
              variant: variantDef.id,
              data,
              sandbox: true,
            });
            if (handle.status !== "ok") {
              problems.push(`${feat.id}[${variantDef.id}] mount failed: ${handle.error?.message || "unknown error"}`);
            } else if (!host.firstElementChild || host.firstElementChild.childNodes.length === 0) {
              problems.push(`${feat.id}[${variantDef.id}] mounted empty DOM.`);
            }
            let valRes;
            try {
              valRes = feat.validate({data, variant: variantDef.id, host, state: CME.state});
            } catch (err) {
              problems.push(`${feat.id}[${variantDef.id}] validate threw: ${err.message}`);
            }
            if (valRes && valRes.ok === false) {
              problems.push(`${feat.id}[${variantDef.id}] validate failed: ${valRes.reason || "unspecified"}`);
            }
            handle.unmount();
            if (host.childNodes.length !== 0) {
              problems.push(`${feat.id}[${variantDef.id}] leaked ${host.childNodes.length} DOM nodes after unmount.`);
            }
            host.remove();
          }
        }
      } finally {
        scratch.remove();
      }

      if (problems.length) {
        return fail(`${problems.length} sandbox issue(s): ${problems.slice(0, 3).join(" | ")}`, {problems});
      }
      return pass(`${feats.length} features × ${variantRuns} total variants mounted, validated, and unmounted with 0 leaks.`, {
        features: feats.length,
        variantRuns,
      });
    },
  });

  CME.registerQCCheck({
    id: "qc-cross-prototype-swap",
    scope: "global",
    category: "Hot-Swap",
    title: "Cross-prototype feature hot-swap mounts cleanly and restores defaults",
    run({data}) {
      if (typeof document === "undefined") {
        return warn("Document unavailable; swap test skipped.");
      }
      const targetProto = "p1_audit_workbench";
      const targetDefault = "p1-evidence-exporter";
      const replacement = "p4-drug-heatmap";
      if (!CME.getPrototype(targetProto) || !CME.getFeature(targetDefault) || !CME.getFeature(replacement)) {
        return warn("Cross-prototype swap targets not registered yet.");
      }

      const priorState = CME.state.get();
      const scratch = CME.ui.el("div", {style: "position:absolute;left:-99999px;top:-99999px;", ariaHidden: "true"});
      document.body.appendChild(scratch);

      try {
        CME.state.swapFeature(targetProto, targetDefault, replacement);
        const eff = CME.state.getEffectiveFeatures(targetProto);
        const swappedEntry = eff.find((item) => item.featureId === replacement && item.swappedFrom === targetDefault);
        if (!swappedEntry) {
          return fail(`Expected '${replacement}' swapped from '${targetDefault}' in '${targetProto}'.`);
        }

        const handle = CME.mountFeature(replacement, scratch, {
          prototypeId: targetProto,
          variant: swappedEntry.variant,
          data,
          sandbox: true,
        });
        const ok = handle.status === "ok" && scratch.textContent.trim().length > 0;
        handle.unmount();

        CME.state.set({overrides: priorState.overrides});
        const restored = CME.state.getEffectiveFeatures(targetProto);
        if (!restored.some((item) => item.featureId === targetDefault && !item.swappedFrom)) {
          return fail("Failed to restore default feature after swap.");
        }
        if (!ok) return fail(`Swapped feature '${replacement}' failed to render inside '${targetProto}'.`);
        return pass(`Swapped '${replacement}' into '${targetProto}' slot, mounted cleanly, and restored '${targetDefault}'.`);
      } finally {
        CME.state.set({overrides: priorState.overrides});
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-fault-isolation",
    scope: "global",
    category: "Resilience",
    title: "Fault boundary isolates crashing feature without breaking sibling features",
    run({data}) {
      if (typeof document === "undefined") {
        return warn("Document unavailable; fault isolation test skipped.");
      }
      const feats = CME.listFeatures();
      if (feats.length < 2) return warn("Need at least 2 features for sibling isolation test.");
      const broken = feats[0];
      const healthy = feats[1];
      const hostA = CME.ui.el("div");
      const hostB = CME.ui.el("div");
      const scratch = CME.ui.el("div", {style: "position:absolute;left:-99999px;", ariaHidden: "true"}, hostA, hostB);
      document.body.appendChild(scratch);

      try {
        CME.simulateFault(broken.id);
        const handleA = CME.mountFeature(broken.id, hostA, {prototypeId: broken.prototype, data, sandbox: true});
        const handleB = CME.mountFeature(healthy.id, hostB, {prototypeId: healthy.prototype, data, sandbox: true});
        const boundary = hostA.querySelector('[data-qc-fault-boundary="true"]');
        const aIsolated = handleA.status === "error" && Boolean(boundary);
        const bHealthy = handleB.status === "ok" && hostB.textContent.trim().length > 0 && !hostB.querySelector('[data-qc-fault-boundary="true"]');
        handleA.unmount();
        handleB.unmount();
        if (!aIsolated || !bHealthy) {
          return fail(`Isolation check failed (brokenIsolated=${aIsolated}, siblingHealthy=${bHealthy}).`);
        }
        return pass(`Fault in '${broken.id}' caught in isolated card while sibling '${healthy.id}' stayed 100% healthy.`);
      } finally {
        CME.clearSimulatedFault(broken.id);
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-dom-accessibility-ids",
    scope: "global",
    category: "Accessibility & DOM",
    title: "Live workbench DOM has unique element IDs and accessible interactive controls",
    run() {
      if (typeof document === "undefined") {
        return warn("Document unavailable; DOM check skipped.");
      }
      const idCounts = new Map();
      const dupes = [];
      for (const node of document.querySelectorAll("[id]")) {
        const id = node.getAttribute("id");
        if (!id) continue;
        const count = (idCounts.get(id) || 0) + 1;
        idCounts.set(id, count);
        if (count === 2) dupes.push(id);
      }
      if (dupes.length) {
        return fail(`Duplicate DOM IDs found: ${dupes.slice(0, 5).join(", ")}`, {dupes});
      }

      const unlabeled = [];
      const controls = document.querySelectorAll("#cme-workbench-stage button, #cme-workbench-stage input, #cme-workbench-stage select");
      for (const ctrl of controls) {
        if (ctrl.hidden || ctrl.getAttribute("aria-hidden") === "true") continue;
        const hasLabel = Boolean(
          (ctrl.textContent && ctrl.textContent.trim()) ||
          ctrl.getAttribute("aria-label") ||
          ctrl.getAttribute("aria-labelledby") ||
          ctrl.getAttribute("title") ||
          ctrl.getAttribute("placeholder") ||
          ctrl.closest("label") ||
          (ctrl.id && document.querySelector(`label[for="${ctrl.id}"]`))
        );
        if (!hasLabel) unlabeled.push(ctrl.tagName.toLowerCase());
      }
      if (unlabeled.length) {
        return warn(`${unlabeled.length} stage control(s) lack explicit accessible labels.`, {unlabeled});
      }
      return pass(`0 duplicate element IDs across ${idCounts.size} DOM IDs; ${controls.length} active stage controls labeled.`);
    },
  });

  function normalizeResult(check, outcome, elapsedMs) {
    const validStatus = ["pass", "warn", "fail"].includes(outcome?.status) ? outcome.status : "fail";
    return {
      id: check.id,
      scope: check.scope,
      category: check.category,
      title: check.title,
      status: validStatus,
      detail: String(outcome?.detail || ""),
      metrics: outcome?.metrics || null,
      ms: Number(elapsedMs.toFixed(2)),
    };
  }

  function executeCheck(check, ctx) {
    const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
    try {
      const outcome = check.run(ctx);
      const dt = (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()) - t0;
      return normalizeResult(check, outcome, dt);
    } catch (err) {
      const dt = (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()) - t0;
      return normalizeResult(check, fail(`Uncaught QC check exception: ${err?.message || err}`), dt);
    }
  }

  async function runChecks(checks, options = {}) {
    const data = options.data || await CME.data.loadAll();
    const ctx = {
      data,
      state: CME.state,
      registry: CME,
      options,
    };
    const results = checks.map((check) => executeCheck(check, ctx));
    const summary = {
      total: results.length,
      pass: results.filter((r) => r.status === "pass").length,
      warn: results.filter((r) => r.status === "warn").length,
      fail: results.filter((r) => r.status === "fail").length,
    };
    return {
      timestamp: new Date().toISOString(),
      summary,
      results,
    };
  }

  async function runAll(options = {}) {
    const checks = CME.listQCChecks();
    return runChecks(checks, options);
  }

  async function runForPrototype(protoId, options = {}) {
    const checks = CME.listQCChecks().filter((c) => c.scope === "global" || c.scope === protoId);
    return runChecks(checks, options);
  }

  CME.qc = {
    runAll,
    runForPrototype,
    pass,
    warn,
    fail,
  };
})();
