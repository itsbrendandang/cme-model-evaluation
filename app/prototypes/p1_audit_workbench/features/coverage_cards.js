(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p1 coverage_cards feature.");
  }

  function matchesDisease(modelDisease, selectedDisease, matchDiseaseFn) {
    if (!selectedDisease) return true;
    if (modelDisease === selectedDisease) return true;
    return typeof matchDiseaseFn === "function" && Boolean(matchDiseaseFn(modelDisease, selectedDisease));
  }

  function makeProgress(value, max, label, elFn) {
    const safeMax = max > 0 ? max : 1;
    const clamped = Math.max(0, Math.min(safeMax, Number(value) || 0));
    const prog = elFn("progress", {
      className: "p1-card-progress",
      max: String(safeMax),
      "aria-label": label,
    });
    prog.max = safeMax;
    prog.value = clamped;
    return prog;
  }

  CME.registerFeature({
    id: "p1-coverage-cards",
    prototype: "p1_audit_workbench",
    title: "Cohort Evidence Coverage Cards",
    slot: "summary",
    category: "Audit",
    variants: [
      { id: "actionable", label: "Actionable Framing" },
      { id: "strict", label: "Strict Numerator" },
    ],
    defaultVariant: "actionable",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;

      function render() {
        const ctx = currentCtx;
        if (!ctx || !container) return;

        const { el, badge, link, formatNum } = ctx.ui;
        const st = ctx.state.get();
        const selectedDisease = (st.selectedDisease || "").trim();
        const variant = ctx.variant === "strict" ? "strict" : "actionable";
        const audit = ctx.data?.audit || {};
        const models = Array.isArray(audit.models) ? audit.models : [];
        const sources = audit.sources || {};
        const culture = audit.culture || ctx.data?.formats?.overall || {};
        const overallFormat = ctx.data?.formats?.overall || {};
        const matchDiseaseFn = ctx.data?.matchDisease;

        const filtered = selectedDisease
          ? models.filter((m) => matchesDisease(m.disease, selectedDisease, matchDiseaseFn))
          : models;

        const total = filtered.length;
        const listedModels = filtered.filter((m) => m.availability === "listed");
        const listedCount = listedModels.length;
        const uncheckedCount = Math.max(0, total - listedCount);
        const growthRecordedCount = filtered.filter((m) => m.growth && m.growth !== "unknown").length;
        const measuredCount = filtered.filter((m) => m.screening === "measured").length;
        const mappedModels = filtered.filter((m) => m.mapped === true);
        const archivalModels = filtered.filter((m) => !m.mapped);

        const tc71 = models.find((m) => m.id === "ACH-000424") || null;
        const tc71MatchesFilter = Boolean(tc71 && matchesDisease(tc71.disease, selectedDisease, matchDiseaseFn));

        const completeCulture = Number(culture.complete ?? overallFormat.complete ?? 0);
        const knownCulture = Number(culture.known ?? overallFormat.known ?? 0);
        const unresolvedCulture = Number(culture.unresolved ?? overallFormat.unresolved ?? 0);
        const recordsCulture = Number(culture.records ?? overallFormat.records ?? 0);
        const uniqueCulture = Number(culture.uniqueModels ?? overallFormat.uniqueModels ?? 0);
        const snapshotCulture = culture.snapshot || overallFormat.snapshot || "Unknown";
        const pctCulture = overallFormat.completion
          ? overallFormat.completion
          : (knownCulture > 0 ? formatNum((completeCulture / knownCulture) * 100, 1) + "%" : "—");

        const scopeLabel = selectedDisease
          ? `Filtered by "${selectedDisease}" · ${total} of ${models.length} models`
          : `Full PedDep 2021 cohort · ${models.length} models`;

        const summaryHeader = el("div", { className: "p1-summary-header" },
          el("div", { className: "p1-summary-meta" },
            el("strong", { className: "p1-scope-label" }, scopeLabel),
            badge(variant === "strict" ? "Strict Numerator" : "Actionable Framing", variant === "strict" ? "warning" : "info")
          ),
          selectedDisease ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => ctx.state.set({ selectedDisease: "" }),
          }, "Clear disease filter") : null
        );

        const repoPct = total > 0 ? formatNum((listedCount / total) * 100, 1) : "0.0";
        const repoHeadingId = ctx.uid("card-repo");
        const repoBadgeText = variant === "strict"
          ? `${uncheckedCount}/${total} unknown / unverified`
          : `${uncheckedCount}/${total} not yet checked`;
        const repoBadgeTone = variant === "strict"
          ? "warning"
          : (listedCount > 0 ? "info" : "warning");

        const repoHeadline = variant === "strict"
          ? `${listedCount}/${total} verified (${repoPct}%)`
          : `${listedCount} / ${total} listed`;

        const repoCopy = variant === "strict"
          ? (listedCount > 0
            ? `${uncheckedCount}/${total} unknown / unverified. Only TC-71 (${tc71 ? tc71.repository : "DSMZ ACC 516"}) has a checked repository listing; stock and delivery time are not yet verified.`
            : `${uncheckedCount}/${total} unknown / unverified in the active disease filter. No models in this subset have checked repository listings.`)
          : (listedCount > 0
            ? `${uncheckedCount}/${total} not yet checked. TC-71 (DSMZ ACC 516) has a verified catalog listing; the remaining ${uncheckedCount} models need procurement verification before ordering.`
            : `${uncheckedCount}/${total} not yet checked in this filter. Focus TC-71 or clear the disease filter to inspect the checked DSMZ ACC 516 model.`);

        const repoCard = el("article", {
          className: "p1-coverage-card",
          dataset: { card: "repository" },
          "aria-labelledby": repoHeadingId,
        },
        el("div", { className: "p1-card-head" },
          el("h3", { id: repoHeadingId }, "Repository listings"),
          badge(repoBadgeText, repoBadgeTone)
        ),
        el("p", { className: "p1-card-metric" }, repoHeadline),
        makeProgress(listedCount, total || 1, "Repository listed models in filtered PedDep cohort", el),
        el("p", { className: "p1-card-copy" }, repoCopy),
        el("div", { className: "p1-card-actions" },
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-primary",
            onClick: () => {
              const liveDisease = (ctx.state.get().selectedDisease || "").trim();
              const includesTc71 = Boolean(tc71 && matchesDisease(tc71.disease, liveDisease, matchDiseaseFn));
              if (liveDisease && includesTc71) {
                ctx.state.set({ selectedModelId: "ACH-000424" });
              } else {
                ctx.state.set({ selectedModelId: "ACH-000424", selectedDisease: "" });
              }
            },
          }, "Focus TC-71 (DSMZ ACC 516)"),
          selectedDisease ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => ctx.state.set({ selectedDisease: "" }),
          }, "Clear disease filter") : null,
          sources.repository?.url ? link("DSMZ ACC 516 listing", sources.repository.url) : null
        ));

        const growthHeadingId = ctx.uid("card-growth");
        const growthCard = el("article", {
          className: "p1-coverage-card",
          dataset: { card: "growth" },
          "aria-labelledby": growthHeadingId,
        },
        el("div", { className: "p1-card-head" },
          el("h3", { id: growthHeadingId }, "Growth outcomes"),
          badge(`${growthRecordedCount}/${total} individual`, "unknown")
        ),
        el("p", { className: "p1-card-metric" }, `Not recorded individually (${growthRecordedCount}/${total})`),
        makeProgress(growthRecordedCount, total || 1, "Individual PedDep growth outcomes recorded", el),
        el("p", { className: "p1-card-copy" },
          `PedDep 2021 does not report individual culture-establishment rates across these ${total} study cell lines.`
        ),
        el("div", { className: "p1-baseline-callout" },
          el("div", { className: "p1-callout-head" },
            badge("Separate catalog baseline", "info"),
            el("strong", null, "Direct-patient culture catalog (aggregate only)")
          ),
          el("p", { className: "p1-callout-metrics" },
            `${completeCulture} / ${knownCulture} known = ${pctCulture} · ${unresolvedCulture} unresolved · ${recordsCulture} records · ${uniqueCulture} unique IDs · Snapshot: ${snapshotCulture}`
          ),
          el("p", { className: "p1-callout-note" },
            "Reported across the direct-patient catalog only; never assigned to individual PedDep 2021 models."
          ),
          sources.culture?.url ? link("Catalog outcomes source", sources.culture.url) : null
        ));

        const crisprHeadingId = ctx.uid("card-crispr");
        const archivalNames = archivalModels.map((m) => m.name).join(", ");
        const mappingSummary = archivalModels.length > 0
          ? `${mappedModels.length}/${total} mapped in 26Q1 embedding · ${archivalModels.length} archival 20Q1: ${archivalNames}.`
          : (total > 0
            ? `${mappedModels.length}/${total} mapped in 26Q1 embedding · 0 archival 20Q1 models in this subset.`
            : "No models match the active disease filter.");

        const crisprCard = el("article", {
          className: "p1-coverage-card",
          dataset: { card: "crispr" },
          "aria-labelledby": crisprHeadingId,
        },
        el("div", { className: "p1-card-head" },
          el("h3", { id: crisprHeadingId }, "CRISPR screens"),
          badge(`${measuredCount}/${total} measured`, measuredCount > 0 ? "verified" : "unknown")
        ),
        el("p", { className: "p1-card-metric" }, `${measuredCount} / ${total} measured`),
        makeProgress(measuredCount, total || 1, "PedDep models with measured CRISPR screens", el),
        el("p", { className: "p1-card-copy" },
          `Genome-scale CRISPR dependency screens measured in Dharia et al. 2021. ${mappingSummary}`
        ),
        el("div", { className: "p1-card-actions" },
          sources.study?.url ? link("Dharia et al. 2021 (PMC8049517)", sources.study.url) : null,
          sources.embedding?.url ? link("26Q1 embedding dataset", sources.embedding.url) : null
        ));

        const grid = el("div", { className: "p1-cards-grid" }, repoCard, growthCard, crisprCard);
        container.replaceChildren(summaryHeader, grid);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          render();
        },
        unmount() {
          currentCtx = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const models = ctx?.data?.audit?.models || [];
      const culture = ctx?.data?.audit?.culture || {};
      if (models.length !== 82) {
        return { ok: false, reason: `Expected 82 PedDep models, got ${models.length}.` };
      }
      if (culture.complete !== 462 || culture.known !== 553) {
        return {
          ok: false,
          reason: `Expected culture complete=462 and known=553, got ${culture.complete}/${culture.known}.`,
        };
      }
      if (ctx?.host) {
        const cards = ctx.host.querySelectorAll(".p1-coverage-card");
        if (cards.length !== 3) {
          return { ok: false, reason: `Expected 3 .p1-coverage-card elements, found ${cards.length}.` };
        }
      }
      return { ok: true };
    },
  });
})();
