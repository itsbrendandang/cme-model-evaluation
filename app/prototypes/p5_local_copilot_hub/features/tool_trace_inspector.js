(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before tool_trace_inspector.js.");

  const FEATURE_ID = "p5-tool-trace-inspector";
  const NATURE_REFS_URL = "https://www.nature.com/articles/s41588-021-00819-w#references";

  function isSafeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function formatTimestamp(iso) {
    if (typeof iso !== "string" || !iso) return "—";
    const tIndex = iso.indexOf("T");
    if (tIndex >= 0) {
      return iso.slice(tIndex + 1, tIndex + 9);
    }
    return iso;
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

  function buildTelemetrySnapshot(data) {
    if (data && typeof data.getTelemetry === "function") {
      return data.getTelemetry();
    }
    return {
      externalCalls: 0,
      queryCount: 0,
      totalRowsScanned: 0,
      queries: [],
    };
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

  function renderTraceTable(ui, traceHost, telemetry) {
    const queries = Array.isArray(telemetry?.queries) ? telemetry.queries : [];
    if (!queries.length) {
      traceHost.replaceChildren(
        ui.el("p", {className: "p5-empty-note"}, "No local tool invocations recorded yet. Run a query in the Local Copilot to inspect live execution traces.")
      );
      return;
    }

    const rows = queries.map((q) => {
      const networkCell = q.external
        ? ui.badge("External", "fail")
        : ui.badge("Local (0 ext)", "verified");
      return ui.el("tr", null,
        ui.el("td", null, q.toolName || "local_query"),
        ui.el("td", null, q.dataset || "open_data"),
        ui.el("td", {className: "p5-num"}, (Number(q.rowCount) || 0).toLocaleString()),
        ui.el("td", {className: "p5-num"}, ui.formatNum(q.ms, 2)),
        ui.el("td", null, networkCell),
        ui.el("td", {title: q.timestamp || ""}, formatTimestamp(q.timestamp))
      );
    });

    const table = ui.el("table", {
      className: "p5-trace-table",
      "aria-label": "Live local tool execution trace",
    },
    ui.el("thead", null,
      ui.el("tr", null,
        ui.el("th", {scope: "col"}, "Tool"),
        ui.el("th", {scope: "col"}, "Dataset"),
        ui.el("th", {scope: "col"}, "Rows scanned"),
        ui.el("th", {scope: "col"}, "Latency (ms)"),
        ui.el("th", {scope: "col"}, "Network"),
        ui.el("th", {scope: "col"}, "Time")
      )
    ),
    ui.el("tbody", null, ...rows)
    );

    traceHost.replaceChildren(ui.el("div", {className: "p5-table-scroll"}, table));
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Local Tool Trace & Bibliography",
    slot: "summary",
    category: "Provenance & Citations",
    variants: [
      {id: "live-trace", label: "Live Local Tool Trace"},
      {id: "bibliography-drawer", label: "77-Work PedDep Bibliography"},
    ],
    defaultVariant: "live-trace",

    mount(container, ctx) {
      let currentCtx = ctx;
      let mounted = true;
      let bibQuery = "";
      let activeVariantRendered = null;
      let unsubTelemetry = null;

      let externalCountEl = null;
      let privacyBannerEl = null;
      let traceHostEl = null;
      let bibListEl = null;
      let bibStatusEl = null;

      function getRefs() {
        return Array.isArray(currentCtx?.data?.references?.rows)
          ? currentCtx.data.references.rows
          : [];
      }

      function updateTelemetryView(telemetry) {
        if (!mounted) return;
        const t = telemetry || buildTelemetrySnapshot(currentCtx.data);
        const extCount = Number(t.externalCalls) || 0;
        const qCount = Number(t.queryCount) || 0;
        const rowsScanned = Number(t.totalRowsScanned) || 0;
        externalCountEl.textContent = `${extCount} external calls`;
        privacyBannerEl.textContent = `External network calls: ${extCount} · Local tool calls: ${qCount} · Rows scanned: ${rowsScanned.toLocaleString()}`;

        if (traceHostEl) renderTraceTable(currentCtx.ui, traceHostEl, t);
      }

      function renderStructure() {
        if (!mounted) return;
        const {ui, data} = currentCtx;
        const variant = currentCtx.variant || "live-trace";
        const refs = getRefs();
        const bibliographyOnly = variant === "bibliography-drawer";
        const models = data?.embedding?.models?.length ?? 0;
        const culture = data?.formats?.overall || data?.audit?.culture;
        const culturePct = culture?.known ? `${ui.formatNum(100 * culture.complete / culture.known, 1)}%` : "—";
        const drugs = data?.screening?.drugs?.length ?? 0;
        const diseaseGroups = data?.screening?.rows?.length ?? 0;
        const media = data?.mediaMatrix?.rows?.length ?? 0;

        activeVariantRendered = variant;
        externalCountEl = ui.el("span", {className: "p5-ext-counter"});
        privacyBannerEl = ui.el("p", {className: "p5-privacy-banner", role: "status"});
        traceHostEl = bibliographyOnly ? null : ui.el("div", {className: "p5-trace-host"});

        const kpis = ui.el("div", {className: "p5-kpi-row", "aria-label": "Platform snapshot"},
          buildKpiCard(ui, "DepMap 26Q1 Models", models > 1180 ? "1,180+" : models.toLocaleString(),
            `${models.toLocaleString()} projected models`),
          buildKpiCard(ui, "Culture Expansion", culturePct,
            culture ? `${culture.complete}/${culture.known} known catalog outcomes` : "Catalog outcomes unavailable"),
          buildKpiCard(ui, "GDSC2 Drug Screen", `${drugs} × ${diseaseGroups}`, "Drugs × disease groups · predicted"),
          buildKpiCard(ui, "Media SOPs", String(media), externalCountEl)
        );

        const searchId = currentCtx.uid(bibliographyOnly ? "bib-search" : "trace-bib-search");
        const searchLabel = `Filter ${refs.length} PedDep 2021 references`;
        const searchInput = ui.el("input", {
          id: searchId,
          type: "search",
          value: bibQuery,
          placeholder: "Search author, title, PMC #, or DOI…",
          "aria-label": bibliographyOnly ? searchLabel : `Quick search ${refs.length} Dharia et al. 2021 works`,
          onInput: (ev) => {
            bibQuery = ev.target.value;
            renderBibliographyItems(ui, bibListEl, bibStatusEl, getRefs(), bibQuery);
          },
        });

        bibStatusEl = ui.el("p", {className: "p5-bib-status", role: "status"});
        bibListEl = ui.el("ol", {className: "p5-bib-list"});
        renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, bibQuery);

        const bibliography = ui.el("div", {className: "p5-bib-content"},
          ui.el("div", {className: "p5-bib-controls"},
            ui.el("label", {htmlFor: searchId, className: "p5-search-label"}, searchLabel),
            searchInput
          ),
          ui.el("p", {className: "p5-bib-note"},
            "Follows the ",
            ui.link("Nature Genetics journal numbering", NATURE_REFS_URL),
            ". PMC entries 24 and 27 cite the same Dempster et al. preprint."
          ),
          bibStatusEl,
          bibListEl
        );

        const root = ui.el("section", {className: "p5-tool-inspector", dataset: {variant}}, kpis);
        if (bibliographyOnly) {
          root.appendChild(ui.el("h2", {className: "p5-feat-title"}, `${refs.length}-Work PedDep 2021 Bibliography`));
          root.appendChild(privacyBannerEl);
          root.appendChild(bibliography);
        } else {
          root.appendChild(ui.el("details", {className: "p5-trace-details"},
            ui.el("summary", null, "Local tool trace"),
            privacyBannerEl,
            traceHostEl
          ));
          root.appendChild(ui.el("details", {className: "p5-bib-details"},
            ui.el("summary", null, `PedDep 2021 bibliography · ${refs.length} works`),
            bibliography
          ));
        }

        container.replaceChildren(root);
        updateTelemetryView(buildTelemetrySnapshot(data));
      }

      renderStructure();

      if (currentCtx?.data && typeof currentCtx.data.subscribeTelemetry === "function") {
        unsubTelemetry = currentCtx.data.subscribeTelemetry((telemetry) => {
          if (!mounted) return;
          updateTelemetryView(telemetry);
        });
      }

      return {
        update(nextCtx) {
          if (!mounted) return;
          currentCtx = nextCtx;
          if ((currentCtx.variant || "live-trace") !== activeVariantRendered) {
            renderStructure();
          } else {
            updateTelemetryView(buildTelemetrySnapshot(currentCtx.data));
          }
        },
        unmount() {
          mounted = false;
          if (typeof unsubTelemetry === "function") {
            unsubTelemetry();
            unsubTelemetry = null;
          }
          externalCountEl = null;
          privacyBannerEl = null;
          traceHostEl = null;
          bibListEl = null;
          bibStatusEl = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const refs = ctx?.data?.references?.rows;
      if (!Array.isArray(refs) || refs.length !== 77) {
        return {
          ok: false,
          reason: `Expected 77 indexed Dharia et al. 2021 references, got ${Array.isArray(refs) ? refs.length : 0}.`,
        };
      }
      const telemetry = typeof ctx?.data?.getTelemetry === "function" ? ctx.data.getTelemetry() : null;
      if (!telemetry || telemetry.externalCalls !== 0) {
        return {
          ok: false,
          reason: `Expected externalCalls === 0, got ${telemetry ? telemetry.externalCalls : "missing telemetry"}.`,
        };
      }
      return {
        ok: true,
        detail: `77 PedDep 2021 references indexed; externalCalls=${telemetry.externalCalls}.`,
      };
    },
  });
})();
