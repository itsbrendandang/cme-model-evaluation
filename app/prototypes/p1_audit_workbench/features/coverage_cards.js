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

        const { el, link, formatNum } = ctx.ui;
        const selectedDisease = (ctx.state.get().selectedDisease || "").trim();
        const strict = ctx.variant === "strict";
        const audit = ctx.data?.audit || {};
        const models = audit.models || [];
        const sources = audit.sources || {};
        const culture = audit.culture || ctx.data?.formats?.overall || {};
        const matchDisease = ctx.data?.matchDisease;
        const filtered = models.filter((m) => matchesDisease(m.disease, selectedDisease, matchDisease));

        const total = filtered.length;
        const screened = filtered.filter((m) => m.screening === "measured").length;
        const archival = filtered.filter((m) => !m.mapped);
        const listed = filtered.filter((m) => m.availability === "listed").length;
        const growthRecorded = filtered.filter((m) => m.growth && m.growth !== "unknown").length;
        const catalogPct = culture.known ? `${formatNum(100 * culture.complete / culture.known, 1)}%` : "—";
        const tc71 = models.find((m) => m.id === "ACH-000424");

        function metric(card, title, value, detail, source) {
          const id = ctx.uid(`card-${card}`);
          return el("article", {
            className: card === "mapping" ? "p1-metric" : "p1-metric p1-coverage-card",
            dataset: { card },
            "aria-labelledby": id,
          },
          el("p", { className: "p1-card-metric" }, value),
          el("h3", { id }, title),
          el("p", { className: "p1-card-copy" }, detail),
          source);
        }

        const summaryHeader = el("div", { className: "p1-summary-header" },
          el("h2", null, selectedDisease
            ? `${selectedDisease} · ${total} of ${models.length} PedDep models`
            : "PedDep 2021 coverage"),
          selectedDisease ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => ctx.state.set({ selectedDisease: "" }),
          }, "Clear disease filter") : null
        );

        const grid = el("div", { className: "p1-cards-grid" },
          metric("crispr", "CRISPR Screened", `${screened} / ${total}`,
            "Historical dependency screens",
            sources.study?.url ? link("Dharia et al. 2021", sources.study.url) : null),
          metric("mapping", "Mapped in DepMap 26Q1", `${total - archival.length} / ${total}`,
            `${archival.length} archival 20Q1`,
            sources.embedding?.url ? link("Embedding dataset", sources.embedding.url) : null),
          metric("growth", "Direct-Patient Catalog Expansion", catalogPct,
            `Separate catalog baseline · ${culture.complete ?? 0}/${culture.known ?? 0} known`,
            sources.culture?.url ? link("Catalog outcomes", sources.culture.url) : null),
          metric("repository", "Repository Verified", `${listed} / ${total}`,
            `${total - listed} not yet checked${strict && total ? ` · ${formatNum(100 * listed / total, 1)}% verified` : ""}`,
            sources.repository?.url ? link("DSMZ ACC 516 listing", sources.repository.url) : null)
        );

        const notes = el("div", { className: "p1-coverage-notes" },
          el("p", null, `Individual PedDep growth outcomes recorded for ${growthRecorded}/${total} models. The catalog baseline pools ${culture.records ?? 0} records across ${culture.uniqueModels ?? 0} models (${culture.unresolved ?? 0} unresolved${culture.snapshot ? `, ${culture.snapshot}` : ""}).`),
          archival.length ? el("p", null, `Archival 20Q1: ${archival.map((m) => m.name).join(", ")}.`) : null,
          el("p", null, strict
            ? "Verification requires a checked repository listing. Stock and delivery remain unconfirmed."
            : "Confirm stock and lead time with the repository before ordering."),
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
            },
          }, "Focus TC-71 (DSMZ ACC 516)") : null
        );

        container.replaceChildren(summaryHeader, grid, notes);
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
        if (ctx.host.querySelectorAll(".p1-metric").length !== 4) {
          return { ok: false, reason: "Expected four metrics in the coverage strip." };
        }
      }
      return { ok: true };
    },
  });
})();
