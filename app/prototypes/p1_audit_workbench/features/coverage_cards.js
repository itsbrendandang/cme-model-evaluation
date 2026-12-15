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

  // Bring the selected-model panel (rendered by the roster module) into view.
  function revealInspector(container) {
    try {
      const pane = container.closest(".proto-p1_audit_workbench")?.querySelector(".p1-inspector");
      if (!pane || typeof pane.scrollIntoView !== "function") return;
      const calm = typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      pane.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    } catch {
      // Scrolling is a convenience only.
    }
  }

  CME.registerFeature({
    id: "p1-coverage-cards",
    prototype: "p1_audit_workbench",
    title: "Cohort Evidence Coverage Cards",
    slot: "summary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;

      function render() {
        const ctx = currentCtx;
        if (!ctx || !container) return;

        const { el, link, formatNum } = ctx.ui;
        const selectedDisease = (ctx.state.get().selectedDisease || "").trim();
        const audit = ctx.data?.audit || {};
        const models = audit.models || [];
        const sources = audit.sources || {};
        const culture = audit.culture || ctx.data?.formats?.overall || {};
        const matchDisease = ctx.data?.matchDisease;
        const filtered = models.filter((m) => matchesDisease(m.disease, selectedDisease, matchDisease));

        const total = filtered.length;
        const screened = filtered.filter((m) => m.screening === "measured").length;
        const archival = filtered.filter((m) => !m.mapped);
        const listedModels = filtered.filter((m) => m.availability === "listed");
        const listed = listedModels.length;
        const growthRecorded = filtered.filter((m) => m.growth && m.growth !== "unknown").length;
        const catalogPct = culture.known ? `${formatNum(100 * culture.complete / culture.known, 1)}%` : "";
        const tc71 = models.find((m) => m.id === "ACH-000424");

        const clearButton = selectedDisease ? el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => ctx.state.set({ selectedDisease: "" }),
        }, "Show all cancer types") : null;

        const summaryHeader = el("div", { className: "p1-summary-header" },
          el("div", null,
            el("h2", null, selectedDisease ? `Evidence coverage · ${selectedDisease}` : "Evidence coverage"),
            el("p", { className: "p1-summary-sub" }, selectedDisease
              ? `${total} of ${models.length} PedDep 2021 models`
              : `All ${models.length} PedDep 2021 models`)
          ),
          clearButton
        );

        if (total === 0) {
          container.replaceChildren(summaryHeader,
            el("p", { className: "p1-empty-state" },
              `None of the ${models.length} PedDep 2021 models are labelled “${selectedDisease}”, so there is no coverage to show. Choose another cancer type or show all.`));
          return;
        }

        function metric(card, title, count, detail, source) {
          const id = ctx.uid(`card-${card}`);
          return el("article", {
            className: "p1-metric p1-coverage-card",
            dataset: { card },
            "aria-labelledby": id,
          },
          el("p", { className: "p1-card-metric" },
            el("span", { className: "p1-card-count" }, String(count)),
            el("span", { className: "p1-card-denominator" }, ` of ${total}`)),
          el("h3", { id }, title),
          el("p", { className: "p1-card-copy" }, detail),
          source);
        }

        const mappingDetail = archival.length
          ? `${archival.length} found only in the older 20Q1 release: ${archival.map((m) => m.name).join(", ")}.`
          : "All matched to the current DepMap release.";
        const repositoryDetail = listed
          ? `${listedModels.map((m) => `${m.name} (${m.repository})`).join(", ")}. ${total - listed} not checked yet.`
          : "No repository has been checked for these models yet.";
        const growthDetail = culture.known
          ? `For reference only: a separate patient-derived catalog reports ${culture.complete} of ${culture.known} culture records with a known outcome completing expansion (${catalogPct}${culture.snapshot ? `, ${culture.snapshot}` : ""}).`
          : "No per-model growth record is available.";

        const grid = el("div", { className: "p1-cards-grid" },
          metric("crispr", "CRISPR screen measured", screened,
            "Published genome-scale dependency screens.",
            sources.study?.url ? link("Dharia et al. 2021", sources.study.url) : null),
          metric("mapping", "Matched in DepMap 26Q1", total - archival.length,
            mappingDetail,
            sources.embedding?.url ? link("26Q1 model table", sources.embedding.url) : null),
          metric("repository", "Repository listing checked", listed,
            repositoryDetail,
            listed && sources.repository?.url ? link("DSMZ listing for TC-71", sources.repository.url) : null),
          metric("growth", "Growth outcome recorded", growthRecorded,
            growthDetail,
            sources.culture?.url ? link("Catalog outcomes", sources.culture.url) : null)
        );

        const notes = el("div", { className: "p1-coverage-notes" },
          el("p", null, "A checked listing is not a stock check. Confirm stock and delivery time with the repository before ordering."),
          tc71 ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              const disease = (ctx.state.get().selectedDisease || "").trim();
              if (matchesDisease(tc71.disease, disease, matchDisease)) {
                ctx.state.set({ selectedModelId: tc71.id });
              } else {
                ctx.state.set({ selectedModelId: tc71.id, selectedDisease: "" });
              }
              revealInspector(container);
            },
          }, "View TC-71 details") : null
        );

        container.replaceChildren(summaryHeader, grid, notes);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          if (nextCtx.changed?.includes("selectedDisease")) render();
        },
        unmount() {
          currentCtx = null;
          container.replaceChildren();
        },
      };
    },
  });
})();
