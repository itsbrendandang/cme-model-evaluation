(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before tool_trace_inspector.js.");

  const FEATURE_ID = "p5-tool-trace-inspector";
  const NATURE_REFS_URL = "https://www.nature.com/articles/s41588-021-00819-w#references";

  function isSafeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function filterReferences(rows, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        String(row.number ?? ""),
        String(row.pmc ?? ""),
        row.citation || "",
        row.url || "",
      ].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  function buildKpiCard(ui, label, value, detail) {
    return ui.el("div", {className: "p5-kpi-card"},
      ui.el("div", {className: "p5-kpi-value"}, value),
      ui.el("div", {className: "p5-kpi-label"}, label),
      ui.el("div", {className: "p5-kpi-sub"}, detail)
    );
  }

  function renderBibliographyItems(ui, listEl, statusEl, allRows, query) {
    const matches = filterReferences(allRows, query);
    if (statusEl) {
      statusEl.textContent = query.trim()
        ? `Showing ${matches.length} of ${allRows.length} matching PedDep 2021 works`
        : `Showing all ${allRows.length} indexed PedDep 2021 works`;
    }
    if (!matches.length) {
      listEl.replaceChildren(
        ui.el("li", {className: "p5-bib-item p5-bib-empty"}, "No references matched your filter.")
      );
      return;
    }
    listEl.replaceChildren(...matches.map((row) => {
      const linkNode = isSafeHttpUrl(row.url)
        ? ui.link("DOI ↗", row.url)
        : ui.badge("DOI unavailable", "unknown");
      return ui.el("li", {
        className: "p5-bib-item",
        value: Number.isFinite(row.number) ? String(row.number) : undefined,
      },
      ui.el("div", {className: "p5-bib-item-meta"},
        ui.badge(`Journal #${row.number}`, "info"),
        ui.badge(`PMC #${row.pmc || row.number}`, "unknown"),
        linkNode
      ),
      ui.el("span", {className: "p5-bib-citation"}, row.citation || "Untitled reference")
      );
    }));
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Platform Snapshot & Bibliography",
    slot: "summary",

    mount(container, ctx) {
      const {ui, data} = ctx;
      const refs = Array.isArray(data?.references?.rows) ? data.references.rows : [];
      const models = data?.embedding?.models?.length ?? 0;
      const culture = data?.formats?.overall || data?.audit?.culture;
      const culturePct = culture?.known ? `${ui.formatNum(100 * culture.complete / culture.known, 1)}%` : "—";
      const drugs = data?.screening?.drugs?.length ?? 0;
      const diseaseGroups = data?.screening?.rows?.length ?? 0;
      const media = data?.mediaMatrix?.rows?.length ?? 0;
      const externalCountEl = ui.el("span", {className: "p5-ext-counter"});
      const privacyBannerEl = ui.el("p", {className: "p5-privacy-banner", role: "status"});

      function showTelemetry(t) {
        const extCount = Number(t?.externalCalls) || 0;
        externalCountEl.textContent = `${extCount} external calls`;
        privacyBannerEl.textContent = `External network calls: ${extCount} · Local tool calls: ${Number(t?.queryCount) || 0}` +
          ` · Rows scanned: ${(Number(t?.totalRowsScanned) || 0).toLocaleString()}`;
      }

      const searchId = ctx.uid("bib-search");
      const searchLabel = `Filter ${refs.length} PedDep 2021 references`;
      const bibStatusEl = ui.el("p", {className: "p5-bib-status", role: "status"});
      const bibListEl = ui.el("ol", {className: "p5-bib-list"});
      renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, "");

      container.replaceChildren(ui.el("section", {className: "p5-tool-inspector"},
        ui.el("div", {className: "p5-kpi-row", "aria-label": "Platform snapshot"},
          buildKpiCard(ui, "DepMap 26Q1 Models", models > 1180 ? "1,180+" : models.toLocaleString(),
            `${models.toLocaleString()} projected models`),
          buildKpiCard(ui, "Culture Expansion", culturePct,
            culture ? `${culture.complete}/${culture.known} known catalog outcomes` : "Catalog outcomes unavailable"),
          buildKpiCard(ui, "GDSC2 Drug Screen", `${drugs} × ${diseaseGroups}`, "Drugs × disease groups · predicted"),
          buildKpiCard(ui, "Media SOPs", String(media), externalCountEl)
        ),
        privacyBannerEl,
        ui.el("details", {className: "p5-bib-details"},
          ui.el("summary", null, `PedDep 2021 bibliography · ${refs.length} works`),
          ui.el("div", {className: "p5-bib-content"},
            ui.el("div", {className: "p5-bib-controls"},
              ui.el("label", {htmlFor: searchId, className: "p5-search-label"}, searchLabel),
              ui.el("input", {
                id: searchId,
                type: "search",
                placeholder: "Search author, title, PMC #, or DOI…",
                onInput: (ev) => renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, ev.target.value),
              })
            ),
            ui.el("p", {className: "p5-bib-note"},
              "Follows the ",
              ui.link("Nature Genetics journal numbering", NATURE_REFS_URL),
              ". PMC entries 24 and 27 cite the same Dempster et al. preprint."
            ),
            bibStatusEl,
            bibListEl
          )
        )
      ));

      showTelemetry(data?.getTelemetry?.());
      const unsubscribe = data?.subscribeTelemetry?.(showTelemetry);
      return {
        update() {},
        unmount() {
          unsubscribe?.();
          container.replaceChildren();
        },
      };
    },
  });
})();
