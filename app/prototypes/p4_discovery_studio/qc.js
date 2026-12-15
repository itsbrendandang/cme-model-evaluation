(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerQCCheck !== "function") {
    throw new Error("core/registry.js must load before p4_discovery_studio/qc.js.");
  }

  const SCOPE = "p4_discovery_studio";
  const SIGNED_PALETTE = new Set(["#285890", "#c5d8ee", "#f3f3f6", "#f6cfbf", "#a83c18"]);
  const METMAP_ORGANS = ["brain", "lung", "liver", "bone", "kidney", "all5"];

  function normalizeColor(raw) {
    if (!raw) return "";
    const s = String(raw).trim().toLowerCase();
    if (!s || s === "none" || s === "transparent") return "";
    if (s === "white") return "#ffffff";
    if (s === "black") return "#000000";
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) {
      return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    const rgba = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
    if (rgba) {
      if (rgba[4] !== undefined && Number(rgba[4]) === 0) return "";
      const toHex = (n) => Number(n).toString(16).padStart(2, "0");
      return "#" + toHex(rgba[1]) + toHex(rgba[2]) + toHex(rgba[3]);
    }
    return s;
  }

  function getSvgColor(node, prop) {
    const attr = node.getAttribute(prop);
    if (attr && attr.toLowerCase() !== "none" && attr.toLowerCase() !== "transparent") {
      return normalizeColor(attr);
    }
    if (node.style && node.style[prop]) {
      const norm = normalizeColor(node.style[prop]);
      if (norm) return norm;
    }
    if (typeof getComputedStyle === "function") {
      const cs = getComputedStyle(node)[prop];
      const norm = normalizeColor(cs);
      if (norm) return norm;
    }
    return "";
  }

  function getHeatCellBg(cell) {
    const btn = cell.querySelector(".p4-cell-btn, button");
    if (btn && btn.style && btn.style.backgroundColor) {
      const norm = normalizeColor(btn.style.backgroundColor);
      if (norm) return norm;
    }
    if (cell.style && cell.style.backgroundColor) {
      const norm = normalizeColor(cell.style.backgroundColor);
      if (norm) return norm;
    }
    if (typeof getComputedStyle === "function") {
      if (btn) {
        const btnBg = normalizeColor(getComputedStyle(btn).backgroundColor);
        if (btnBg) return btnBg;
      }
      const cellBg = normalizeColor(getComputedStyle(cell).backgroundColor);
      if (cellBg) return cellBg;
    }
    return "";
  }

  function createScratchHost(width = 960) {
    const scratch = CME.ui.el("div", {
      style: `position:absolute;left:-99999px;top:-99999px;width:${width}px;`,
      ariaHidden: "true",
    });
    document.body.appendChild(scratch);
    return scratch;
  }

  function collectHeatmapCells(root) {
    let cells = Array.from(root.querySelectorAll("tbody td.p4-heat-td, tbody td.p4-heat-cell"));
    if (!cells.length) {
      cells = Array.from(root.querySelectorAll("tbody td")).filter((td) =>
        Boolean(td.querySelector(".p4-cell-btn, button")) || /^[−-]?\d+\.\d{2}$/.test(td.textContent.trim())
      );
    }
    return cells;
  }

  function inspectDrugHeatmapVariant(data, variant) {
    const stateBefore = JSON.stringify(CME.state.get());
    const scratch = createScratchHost(1040);
    let handle = null;
    try {
      handle = CME.mountFeature("p4-drug-heatmap", scratch, {
        prototypeId: SCOPE,
        variant,
        data,
        sandbox: true,
      });
      if (handle.status !== "ok") {
        return {
          ok: false,
          reason: `p4-drug-heatmap[${variant}] failed to mount: ${handle.error?.message || "unknown error"}`,
        };
      }
      if (JSON.stringify(CME.state.get()) !== stateBefore) {
        return {
          ok: false,
          reason: `p4-drug-heatmap[${variant}] mutated CME.state synchronously during mount().`,
        };
      }

      const legendNodes = Array.from(scratch.querySelectorAll(".p4-legend, .p4-legend-disclosure"));
      const legendText = (legendNodes.length
        ? legendNodes.map((n) => n.textContent).join(" ")
        : scratch.textContent
      ).trim();
      const legendLower = legendText.toLowerCase();

      if (!legendLower.includes("predicted mean z-score")) {
        return { ok: false, reason: `p4-drug-heatmap[${variant}] legend missing 'Predicted mean z-score'.` };
      }
      if (!legendLower.includes("gdsc2 v8.5")) {
        return { ok: false, reason: `p4-drug-heatmap[${variant}] legend missing 'GDSC2 v8.5'.` };
      }
      if (!legendLower.includes("not measured per patient")) {
        return { ok: false, reason: `p4-drug-heatmap[${variant}] legend missing 'not measured per patient'.` };
      }

      const scrollHint = scratch.querySelector(".p4-scroll-hint");
      if (!scrollHint || !scrollHint.textContent.trim()) {
        return { ok: false, reason: `p4-drug-heatmap[${variant}] missing rendered .p4-scroll-hint.` };
      }

      const cells = collectHeatmapCells(scratch);
      if (!cells.length) {
        return { ok: false, reason: `p4-drug-heatmap[${variant}] rendered 0 heatmap cells.` };
      }

      const scores = [];
      const bgs = [];
      for (const cell of cells) {
        const text = (cell.querySelector(".p4-cell-btn, button")?.textContent || cell.textContent || "").trim();
        if (!/^[−-]?\d+\.\d{2}$/.test(text)) {
          return {
            ok: false,
            reason: `p4-drug-heatmap[${variant}] score '${text}' is not formatted to 2 decimals.`,
          };
        }
        const bg = getHeatCellBg(cell);
        if (!SIGNED_PALETTE.has(bg)) {
          return {
            ok: false,
            reason: `p4-drug-heatmap[${variant}] cell fill '${bg || "empty"}' is outside WCAG-AA signed palette.`,
          };
        }
        scores.push(text);
        bgs.push(bg);
      }

      const uniquePaletteSteps = new Set(bgs);
      if (uniquePaletteSteps.size !== 5) {
        return {
          ok: false,
          reason: `p4-drug-heatmap[${variant}] expected all 5 signed palette steps, saw ${uniquePaletteSteps.size}.`,
        };
      }

      return { ok: true, legendText, scores, bgs };
    } finally {
      if (handle) {
        try {
          handle.unmount();
        } catch {
          // Ensure scratch node is always removed.
        }
      }
      scratch.remove();
    }
  }

  CME.registerQCCheck({
    id: "qc-p4-palette-and-catalog",
    scope: SCOPE,
    category: "Visual Encoding",
    title: "Curated-10 palette + #8a9992 fallback + #192e2b catalog stroke verified",
    run({ data }) {
      const emb = data?.embedding;
      if (!emb || !Array.isArray(emb.top10Lineages) || !Array.isArray(emb.models)) {
        return CME.qc.fail("Embedding dataset missing top10Lineages or models.");
      }

      const distinctTop10 = new Set(emb.top10Lineages.filter((x) => typeof x === "string" && x.trim()));
      if (distinctTop10.size !== 10) {
        return CME.qc.fail(`Expected 10 distinct top10Lineages, got ${distinctTop10.size}.`);
      }

      const remainingLineages = emb.lineageCounts
        ? emb.lineageCounts.filter((d) => !distinctTop10.has(d.lineage))
        : [];
      if (!remainingLineages.length) {
        return CME.qc.fail("Expected remaining lineages outside top10Lineages to map to #8a9992 fallback.");
      }

      if (typeof document === "undefined") {
        return CME.qc.warn("top10Lineages (10 distinct) verified; document unavailable so DOM check skipped.", {
          top10Lineages: distinctTop10.size,
          remainingLineages: remainingLineages.length,
        });
      }

      if (!CME.getFeature("p4-dependency-map")) {
        return CME.qc.fail("Feature 'p4-dependency-map' is not registered.");
      }

      const stateBefore = JSON.stringify(CME.state.get());
      const scratch = createScratchHost(960);
      let handle = null;

      try {
        handle = CME.mountFeature("p4-dependency-map", scratch, {
          prototypeId: SCOPE,
          variant: "curated-10",
          data,
          sandbox: true,
        });
        if (handle.status !== "ok") {
          return CME.qc.fail(`p4-dependency-map[curated-10] mount failed: ${handle.error?.message || "unknown error"}`);
        }
        if (JSON.stringify(CME.state.get()) !== stateBefore) {
          return CME.qc.fail("p4-dependency-map[curated-10] mutated CME.state synchronously during mount().");
        }

        const svgs = Array.from(scratch.querySelectorAll("svg"));
        const scatterSvg = svgs.sort(
          (a, b) => b.querySelectorAll("circle").length - a.querySelectorAll("circle").length
        )[0];
        if (!scatterSvg) {
          return CME.qc.fail("p4-dependency-map[curated-10] rendered no SVG scatter plot.");
        }

        const dots = Array.from(scatterSvg.querySelectorAll("circle")).filter((c) => Boolean(getSvgColor(c, "fill")));
        if (dots.length < emb.models.length) {
          return CME.qc.fail(`Expected >= ${emb.models.length} plotted dots in curated-10, found ${dots.length}.`);
        }

        const fillSet = new Set(dots.map((d) => getSvgColor(d, "fill")));
        if (!fillSet.has("#8a9992")) {
          return CME.qc.fail("Missing #8a9992 fallback fill for lineages outside top10Lineages.");
        }
        const curatedFills = Array.from(fillSet).filter((c) => c !== "#8a9992");
        if (curatedFills.length !== 10) {
          return CME.qc.fail(`Expected 10 distinct curated fills + #8a9992 fallback, got ${curatedFills.length} non-fallback fills.`);
        }

        const expectedCatalogCount = emb.models.filter((m) => m.inCatalog).length;
        const darkStrokeDots = dots.filter((d) => getSvgColor(d, "stroke") === "#192e2b");
        const classCatalogDots = dots.filter((d) => d.classList.contains("is-catalog"));
        const hasStylesheets = typeof document.styleSheets !== "undefined" && document.styleSheets.length > 0;

        if (darkStrokeDots.length < expectedCatalogCount) {
          if (hasStylesheets || classCatalogDots.length < expectedCatalogCount) {
            return CME.qc.fail(
              `Expected ${expectedCatalogCount} catalog models with dark stroke #192e2b, found ${darkStrokeDots.length} (class .is-catalog: ${classCatalogDots.length}).`
            );
          }
        }

        return CME.qc.pass(
          `Verified 10 distinct curated fills + #8a9992 fallback across ${dots.length} plotted models and ${expectedCatalogCount} catalog strokes (#192e2b), with 0 state mutations.`,
          {
            plottedDots: dots.length,
            curatedFills: curatedFills.length,
            catalogModels: expectedCatalogCount,
          }
        );
      } finally {
        if (handle) {
          try {
            handle.unmount();
          } catch {
            // Complete cleanup.
          }
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-peddep-reconciliation",
    scope: SCOPE,
    category: "Cohort Mapping",
    title: "PedDep 2021 spotlight reconciles 79/82 mapped + 3 archival 20Q1 lines (TTC642, R262, RH18DM)",
    run({ data }) {
      const emb = data?.embedding;
      const auditModels = data?.audit?.models || [];
      if (!emb || !(emb.peddepIds instanceof Set) || !Array.isArray(emb.models)) {
        return CME.qc.fail("Embedding dataset missing peddepIds Set or models array.");
      }
      if (emb.peddepIds.size !== 82) {
        return CME.qc.fail(`Expected data.embedding.peddepIds.size === 82, got ${emb.peddepIds.size}.`);
      }

      const mappedInEmb = emb.models.filter((m) => m.inPeddep);
      if (mappedInEmb.length !== 79) {
        return CME.qc.fail(`Expected 79 models with inPeddep === true, got ${mappedInEmb.length}.`);
      }

      const unmappedAudit = auditModels.filter((m) => !m.mapped);
      const expectedArchival = ["TTC642", "R262", "RH18DM"];
      const unmappedNames = new Set(unmappedAudit.map((m) => m.name));
      if (unmappedAudit.length !== 3 || expectedArchival.some((name) => !unmappedNames.has(name))) {
        return CME.qc.fail(
          `Expected exact 3 unmapped 20Q1 lines (TTC642, R262, RH18DM), got [${Array.from(unmappedNames).join(", ")}].`
        );
      }

      if (typeof document === "undefined") {
        return CME.qc.warn("79/82 PedDep reconciliation verified in data; document unavailable so DOM check skipped.", {
          peddepTotal: emb.peddepIds.size,
          mappedInEmb: mappedInEmb.length,
          archivalCount: unmappedAudit.length,
        });
      }

      if (!CME.getFeature("p4-dependency-map")) {
        return CME.qc.fail("Feature 'p4-dependency-map' is not registered.");
      }

      const stateBefore = JSON.stringify(CME.state.get());
      const scratch = createScratchHost(960);
      let handle = null;

      try {
        handle = CME.mountFeature("p4-dependency-map", scratch, {
          prototypeId: SCOPE,
          variant: "peddep-spotlight",
          data,
          sandbox: true,
        });
        if (handle.status !== "ok") {
          return CME.qc.fail(`p4-dependency-map[peddep-spotlight] mount failed: ${handle.error?.message || "unknown error"}`);
        }
        if (JSON.stringify(CME.state.get()) !== stateBefore) {
          return CME.qc.fail("p4-dependency-map[peddep-spotlight] mutated CME.state synchronously during mount().");
        }

        const domText = scratch.textContent || "";
        const requiredTokens = ["79", "82", "TTC642", "R262", "RH18DM"];
        const missingTokens = requiredTokens.filter((tok) => !domText.includes(tok));
        if (missingTokens.length) {
          return CME.qc.fail(`peddep-spotlight rendered DOM missing expected tokens: ${missingTokens.join(", ")}.`);
        }

        handle.unmount();
        handle = null;
        if (scratch.childNodes.length !== 0) {
          return CME.qc.fail(`p4-dependency-map[peddep-spotlight] leaked ${scratch.childNodes.length} DOM nodes after unmount.`);
        }

        return CME.qc.pass("Reconciled 79 of 82 PedDep 2021 mapped models and explicit 20Q1 archival callout (TTC642, R262, RH18DM).", {
          peddepTotal: 82,
          mapped: 79,
          archival: expectedArchival,
        });
      } finally {
        if (handle) {
          try {
            handle.unmount();
          } catch {
            // Complete cleanup.
          }
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-drug-heatmap-precision-and-legend",
    scope: SCOPE,
    category: "Predictive Disclosure",
    title: "GDSC2 v8.5 24×25 drug heatmap precision (2 decimals), disclosure legend, scroll hint & band contrast",
    run({ data }) {
      const scr = data?.screening;
      if (!scr || !Array.isArray(scr.rows) || !Array.isArray(scr.drugs)) {
        return CME.qc.fail("Screening dataset missing rows or drugs.");
      }
      if (scr.rows.length !== 24 || scr.drugs.length !== 25) {
        return CME.qc.fail(`Expected 24×25 screening matrix, got ${scr.rows.length}×${scr.drugs.length}.`);
      }
      for (const row of scr.rows) {
        if (!Array.isArray(row.values) || row.values.length !== 25 || row.values.some((v) => !Number.isFinite(v))) {
          return CME.qc.fail(`Non-finite or incomplete screening values for '${row.cancerType}'.`);
        }
      }

      if (typeof document === "undefined") {
        return CME.qc.warn("24×25 finite screening matrix verified; document unavailable so DOM check skipped.", {
          rows: scr.rows.length,
          drugs: scr.drugs.length,
        });
      }

      if (!CME.getFeature("p4-drug-heatmap")) {
        return CME.qc.fail("Feature 'p4-drug-heatmap' is not registered.");
      }

      const tight = inspectDrugHeatmapVariant(data, "tight-bands");
      if (!tight.ok) return CME.qc.fail(tight.reason);

      const standard = inspectDrugHeatmapVariant(data, "standard-bands");
      if (!standard.ok) return CME.qc.fail(standard.reason);

      if (tight.bgs.length !== standard.bgs.length) {
        return CME.qc.fail(`Cell count mismatch between tight-bands (${tight.bgs.length}) and standard-bands (${standard.bgs.length}).`);
      }

      if (tight.scores.length >= 300) {
        if (!tight.scores.includes("−1.67") && !tight.scores.includes("-1.67")) {
          return CME.qc.fail("Expected 2-decimal formatted score '−1.67' in rendered drug heatmap.");
        }
      }
      if (!tight.scores.includes("1.55") || !standard.scores.includes("1.55")) {
        return CME.qc.fail("Expected 2-decimal formatted score '1.55' in rendered drug heatmap.");
      }

      if (!tight.legendText.includes("0.75") || !tight.legendText.includes("0.25")) {
        return CME.qc.fail("tight-bands legend missing 0.25 / 0.75 threshold labels.");
      }
      if (!standard.legendText.includes("0.5")) {
        return CME.qc.fail("standard-bands legend missing 0.5 / 1 threshold labels.");
      }

      let diffBands = 0;
      for (let i = 0; i < tight.bgs.length; i++) {
        if (tight.bgs[i] !== standard.bgs[i]) diffBands++;
      }
      if (diffBands === 0) {
        return CME.qc.fail("tight-bands and standard-bands produced identical cell band classifications.");
      }

      return CME.qc.pass(
        `24×25 matrix finite; 2-decimal scores (e.g. −1.67, 1.55), GDSC2 v8.5 non-clinical legend, scroll hint & WCAG-AA 5-step bands verified (${diffBands}/${tight.bgs.length} cells shift between tight and standard bands).`,
        {
          cellsChecked: tight.bgs.length,
          bandShiftCount: diffBands,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-metmap-and-pure-lifecycle",
    scope: SCOPE,
    category: "Data & Lifecycle",
    title: "MetMap 500 (26 groups, n >= 5) + pure mount/update/unmount across all P4 default features",
    run({ data }) {
      const metRows = data?.metastasis?.rows;
      if (!Array.isArray(metRows) || metRows.length !== 26) {
        return CME.qc.fail(`Expected 26 MetMap groups, got ${Array.isArray(metRows) ? metRows.length : 0}.`);
      }

      for (const row of metRows) {
        if (!Number.isFinite(row.nLines) || row.nLines < 5) {
          return CME.qc.fail(`MetMap group '${row.cancerType}' has nLines=${row.nLines} (< 5).`);
        }
        for (const organ of METMAP_ORGANS) {
          if (!Number.isFinite(row.potentials?.[organ])) {
            return CME.qc.fail(`Non-finite MetMap potential for '${row.cancerType}' (${organ}).`);
          }
        }
      }

      const proto = CME.getPrototype(SCOPE);
      if (!proto) {
        return CME.qc.fail(`Prototype '${SCOPE}' is not registered.`);
      }

      if (typeof document === "undefined") {
        return CME.qc.warn("MetMap 26×6 (n >= 5) verified; document unavailable so lifecycle DOM check skipped.", {
          metmapGroups: metRows.length,
        });
      }

      const scratch = createScratchHost(960);
      const handles = [];

      try {
        for (const df of proto.defaultFeatures) {
          if (!CME.getFeature(df.featureId)) {
            return CME.qc.fail(`Default P4 feature '${df.featureId}' is not registered.`);
          }

          const host = CME.ui.el("div");
          scratch.appendChild(host);
          const stateBeforeMount = JSON.stringify(CME.state.get());

          const handle = CME.mountFeature(df.featureId, host, {
            prototypeId: SCOPE,
            variant: df.variant,
            data,
            sandbox: true,
          });
          handles.push({ handle, host, featureId: df.featureId });

          if (handle.status !== "ok") {
            return CME.qc.fail(`Default feature '${df.featureId}[${df.variant}]' mount failed: ${handle.error?.message || "unknown error"}`);
          }
          if (JSON.stringify(CME.state.get()) !== stateBeforeMount) {
            return CME.qc.fail(`Feature '${df.featureId}[${df.variant}]' mutated CME.state synchronously during mount().`);
          }
          if (!host.firstElementChild || host.firstElementChild.childNodes.length === 0) {
            return CME.qc.fail(`Feature '${df.featureId}[${df.variant}]' mounted empty DOM.`);
          }

          const stateBeforeUpdate = JSON.stringify(CME.state.get());
          handle.update({
            prototypeId: SCOPE,
            variant: df.variant,
            data,
            sandbox: true,
          });
          if (handle.status !== "ok") {
            return CME.qc.fail(`Feature '${df.featureId}[${df.variant}]' failed during update(): ${handle.error?.message || "unknown error"}`);
          }
          if (JSON.stringify(CME.state.get()) !== stateBeforeUpdate) {
            return CME.qc.fail(`Feature '${df.featureId}[${df.variant}]' mutated CME.state synchronously during update().`);
          }

          handle.unmount();
          if (host.childNodes.length !== 0) {
            return CME.qc.fail(`Feature '${df.featureId}[${df.variant}]' left ${host.childNodes.length} child nodes after unmount().`);
          }
          host.remove();
        }

        return CME.qc.pass(
          `Verified 26 MetMap groups (all n >= 5, 6 finite organs) and pure mount/update/unmount with 0 state mutations across ${proto.defaultFeatures.length} P4 default features.`,
          {
            metmapGroups: metRows.length,
            featuresTested: proto.defaultFeatures.length,
          }
        );
      } finally {
        for (const item of handles) {
          try {
            item.handle.unmount();
          } catch {
            // Ensure full cleanup.
          }
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-a11y-and-cross-proto-swap",
    scope: SCOPE,
    category: "Modularity & Accessibility",
    title: "P4 features are cross-prototype swappable, keyboard-accessible, and leak-free on IDs",
    run({ data }) {
      if (typeof document === "undefined") {
        return CME.qc.warn("Document unavailable; accessibility and cross-prototype mount check skipped.");
      }

      const proto = CME.getPrototype(SCOPE);
      if (!proto) return CME.qc.fail(`Prototype '${SCOPE}' is not registered.`);

      const scratch = createScratchHost(960);
      const handles = [];

      try {
        for (const df of proto.defaultFeatures) {
          const host = CME.ui.el("div");
          scratch.appendChild(host);
          const handle = CME.mountFeature(df.featureId, host, {
            prototypeId: "p1_audit_workbench",
            variant: df.variant,
            data,
            sandbox: true,
          });
          handles.push(handle);
          if (handle.status !== "ok" || !host.textContent.trim()) {
            return CME.qc.fail(`Feature '${df.featureId}' failed cross-prototype mount inside 'p1_audit_workbench'.`);
          }
        }

        const idSet = new Set();
        const dupIds = [];
        for (const node of scratch.querySelectorAll("[id]")) {
          const id = node.getAttribute("id");
          if (!id) continue;
          if (idSet.has(id)) dupIds.push(id);
          idSet.add(id);
        }
        if (dupIds.length) {
          return CME.qc.fail(`Duplicate element IDs across P4 modules: ${dupIds.slice(0, 4).join(", ")}.`);
        }

        const controls = Array.from(scratch.querySelectorAll("button, input, select"));
        for (const ctrl of controls) {
          if (ctrl.hidden || ctrl.getAttribute("aria-hidden") === "true") continue;
          const labeled = Boolean(
            (ctrl.textContent && ctrl.textContent.trim()) ||
            ctrl.getAttribute("aria-label") ||
            ctrl.getAttribute("aria-labelledby") ||
            ctrl.getAttribute("title") ||
            ctrl.getAttribute("placeholder") ||
            ctrl.closest("label") ||
            (ctrl.id && scratch.querySelector(`label[for="${ctrl.id}"]`))
          );
          if (!labeled) {
            return CME.qc.fail(`Unlabeled interactive control <${ctrl.tagName.toLowerCase()}> inside P4 modules.`);
          }
        }

        const focusableDots = scratch.querySelectorAll('svg circle[tabindex="0"]');
        if (focusableDots.length === 0) {
          return CME.qc.fail("p4-dependency-map scatter <circle> points lack keyboard tabindex='0'.");
        }

        return CME.qc.pass(
          `Verified cross-prototype mounting in p1_audit_workbench, 0 duplicate IDs, ${controls.length} labeled controls, and ${focusableDots.length} keyboard-focusable scatter points.`,
          {
            controls: controls.length,
            focusableDots: focusableDots.length,
          }
        );
      } finally {
        for (const h of handles) {
          try {
            h.unmount();
          } catch {
            // Ensure full cleanup.
          }
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-source-overview-separation",
    scope: SCOPE,
    category: "Source Separation",
    title: "Selected cancer 3-source overview separates mouse, CRISPR, and GDSC2 predictions",
    run({ data }) {
      if (typeof document === "undefined") {
        return CME.qc.warn("Document unavailable; 3-source overview separation DOM check skipped.");
      }

      if (!CME.getFeature("p4-metastasis-tropism")) {
        return CME.qc.fail("Feature 'p4-metastasis-tropism' is not registered.");
      }

      const stateBefore = JSON.stringify(CME.state.get());
      const scratch = createScratchHost(1040);
      let handle = null;

      try {
        handle = CME.mountFeature("p4-metastasis-tropism", scratch, {
          prototypeId: SCOPE,
          variant: "organ-matrix",
          data,
          sandbox: true,
        });
        if (handle.status !== "ok") {
          return CME.qc.fail(
            `p4-metastasis-tropism[organ-matrix] failed to mount: ${handle.error?.message || "unknown error"}`
          );
        }
        if (JSON.stringify(CME.state.get()) !== stateBefore) {
          return CME.qc.fail("p4-metastasis-tropism[organ-matrix] mutated CME.state synchronously during mount().");
        }

        const brief = scratch.querySelector('.p4-source-brief[data-p4-source-brief="true"]');
        if (!brief) {
          return CME.qc.fail('Missing .p4-source-brief[data-p4-source-brief="true"] 3-source cancer overview.');
        }

        const cards = Array.from(brief.querySelectorAll(".p4-source-card"));
        if (cards.length !== 3) {
          return CME.qc.fail(`Expected 3 separate .p4-source-card panels inside .p4-source-brief, found ${cards.length}.`);
        }

        const metmapCard = brief.querySelector('.p4-source-card[data-source="metmap"]');
        const crisprCard = brief.querySelector('.p4-source-card[data-source="crispr"]');
        const gdsc2Card = brief.querySelector('.p4-source-card[data-source="gdsc2"]');
        if (!metmapCard || !crisprCard || !gdsc2Card) {
          return CME.qc.fail("Missing one or more required source cards (metmap, crispr, gdsc2).");
        }

        const briefText = brief.textContent || "";
        const briefLower = briefText.toLowerCase();
        if (!briefLower.includes("not measured per patient")) {
          return CME.qc.fail("3-source overview missing explicit 'not measured per patient' disclosure.");
        }
        if (!briefLower.includes("never combined into one score")) {
          return CME.qc.fail("3-source overview missing explicit 'never combined into one score' statement.");
        }

        const metText = metmapCard.textContent || "";
        const crisprText = crisprCard.textContent || "";
        const gdsc2Text = gdsc2Card.textContent || "";
        if (!metText.includes("MetMap 500") || metText.includes("DepMap 26Q1") || metText.includes("GDSC2 v8.5")) {
          return CME.qc.fail("MetMap source card failed strict separation of MetMap 500 from DepMap 26Q1 / GDSC2 v8.5.");
        }
        if (!crisprText.includes("DepMap 26Q1") || crisprText.includes("MetMap 500") || crisprText.includes("GDSC2 v8.5")) {
          return CME.qc.fail("CRISPR source card failed strict separation of DepMap 26Q1 from MetMap 500 / GDSC2 v8.5.");
        }
        if (
          !gdsc2Text.includes("GDSC2 v8.5") ||
          !gdsc2Text.toLowerCase().includes("not measured per patient") ||
          gdsc2Text.includes("MetMap 500") ||
          gdsc2Text.includes("DepMap 26Q1")
        ) {
          return CME.qc.fail("GDSC2 source card failed strict separation or missing 'not measured per patient' disclosure.");
        }

        const workspace = scratch.querySelector(".p4-met-workspace");
        const inspector = scratch.querySelector(".p4-met-workspace .p4-met-inspector");
        const metTable = scratch.querySelector(".p4-met-workspace .p4-met-table");
        const metRows = scratch.querySelectorAll(".p4-met-workspace .p4-met-table tbody tr");
        if (!workspace || !inspector || !inspector.textContent.trim()) {
          return CME.qc.fail("Missing .p4-met-workspace .p4-met-inspector panel beside MetMap table.");
        }
        if (!metTable || metRows.length !== 26) {
          return CME.qc.fail(`Expected 26 rows in .p4-met-workspace .p4-met-table, found ${metRows.length}.`);
        }

        handle.unmount();
        handle = null;
        if (scratch.childNodes.length !== 0) {
          return CME.qc.fail(`p4-metastasis-tropism leaked ${scratch.childNodes.length} child nodes after unmount().`);
        }

        return CME.qc.pass(
          "Verified 3-source cancer overview separates MetMap 500 (mice), DepMap 26Q1 (CRISPR), and GDSC2 v8.5 (predicted, not measured per patient), never combined into one score, with .p4-met-inspector beside the 26-row MetMap table and 0 leaked nodes.",
          {
            sourceCards: cards.length,
            metmapRows: metRows.length,
          }
        );
      } finally {
        if (handle) {
          try {
            handle.unmount();
          } catch {
            // Ensure full cleanup.
          }
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p4-metmap-3d-organs",
    scope: SCOPE,
    category: "3D Anatomy",
    title: "HuBMAP HRA (CC BY 4.0) 3D reference organs bundle & interactive viewer verified",
    run({ data }) {
      const organs3d = data?.organs3d;
      if (!organs3d || organs3d.license !== "CC BY 4.0") {
        return CME.qc.fail("3D organ bundle missing or lacks CC BY 4.0 license metadata.");
      }
      if (!organs3d.body?.v?.length || !organs3d.body?.f?.length) {
        return CME.qc.fail("3D organ bundle missing reference upper-body silhouette mesh.");
      }
      const requiredOrgans = ["brain", "lung", "liver", "bone", "kidney"];
      for (const key of requiredOrgans) {
        const mesh = organs3d.organs?.[key];
        if (!mesh || !Array.isArray(mesh.v) || !mesh.v.length || !Array.isArray(mesh.f) || !mesh.f.length) {
          return CME.qc.fail(`3D organ bundle missing mesh vertices/faces for '${key}'.`);
        }
        if (!Array.isArray(mesh.centroid) || mesh.centroid.length !== 3) {
          return CME.qc.fail(`3D organ bundle missing 3D centroid for '${key}'.`);
        }
      }

      if (typeof document === "undefined") {
        return CME.qc.warn("3D organ bundle metadata and meshes verified; document unavailable so DOM check skipped.", {
          organs: requiredOrgans.length,
        });
      }

      const stateBefore = JSON.stringify(CME.state.get());
      const scratch = createScratchHost(1040);
      let handle = null;

      try {
        handle = CME.mountFeature("p4-metastasis-tropism", scratch, {
          prototypeId: SCOPE,
          variant: "organ-matrix",
          data,
          sandbox: true,
        });
        if (handle.status !== "ok") {
          return CME.qc.fail(`p4-metastasis-tropism[organ-matrix] mount failed: ${handle.error?.message || "unknown error"}`);
        }
        if (JSON.stringify(CME.state.get()) !== stateBefore) {
          return CME.qc.fail("p4-metastasis-tropism[organ-matrix] mutated CME.state synchronously during 3D organ mount().");
        }

        const card = scratch.querySelector('.p4-organ3d-card[data-p4-organ3d="true"]');
        const canvas = card?.querySelector("canvas.p4-organ3d-canvas");
        const pills = card ? card.querySelectorAll(".p4-organ3d-pill") : [];
        const cardText = card?.textContent || "";

        if (!card || !canvas) {
          return CME.qc.fail('Missing .p4-organ3d-card[data-p4-organ3d="true"] or canvas.p4-organ3d-canvas.');
        }
        if (pills.length !== 5) {
          return CME.qc.fail(`Expected 5 .p4-organ3d-pill spotlight buttons, found ${pills.length}.`);
        }
        if (!cardText.includes("HuBMAP") || !cardText.includes("CC BY 4.0") || !cardText.toLowerCase().includes("not an individual patient scan")) {
          return CME.qc.fail("3D organ card missing HuBMAP CC BY 4.0 attribution or non-clinical disclosure.");
        }

        handle.unmount();
        handle = null;
        if (scratch.childNodes.length !== 0) {
          return CME.qc.fail(`3D organ viewer leaked ${scratch.childNodes.length} DOM nodes after unmount().`);
        }

        return CME.qc.pass(
          "Verified CC BY 4.0 HuBMAP 3D reference organ meshes (5 organs + upper-body silhouette), 5 spotlight pills, attribution & non-clinical disclosure, and 0 leaked DOM nodes.",
          {
            organs: requiredOrgans.length,
            bodyFaces: Math.floor(organs3d.body.f.length / 3),
          }
        );
      } finally {
        if (handle) {
          try {
            handle.unmount();
          } catch {
            // Ensure full cleanup.
          }
        }
        scratch.remove();
      }
    },
  });
})();
