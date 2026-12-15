(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p3_trajectory_forecaster/features/culture_outcomes_panel.js.");
  }

  const FEATURE_ID = "p3-culture-outcomes";
  const PROTOTYPE_ID = "p3_trajectory_forecaster";
  const FORMAT_ORDER = ["All formats", "Adherent", "Organoid", "Spheroid", "Mixed", "Suspension"];

  const DISEASE_LINEAGE_HINTS = [
    { match: ["ewing"], lineages: ["Bone", "Soft Tissue"] },
    { match: ["osteosarcoma", "chondrosarcoma", "bone"], lineages: ["Bone"] },
    { match: ["rhabdomyosarcoma", "synovial", "soft tissue", "sarcoma", "liposarcoma"], lineages: ["Soft Tissue"] },
    { match: ["medulloblastoma", "glioma", "glioblastoma", "ependymoma", "atrt", "brain", "cns"], lineages: ["Brain or Spinal Cord"] },
    { match: ["neuroblastoma", "neuroblast"], lineages: ["Neuroblast"] },
    { match: ["wilms", "renal", "kidney", "rhabdoid"], lineages: ["Kidney"] },
    { match: ["pancreas", "pancreatic"], lineages: ["Pancreas"] },
    { match: ["gastric", "stomach"], lineages: ["Gastric"] },
    { match: ["esophagus", "esophageal"], lineages: ["Esophagus"] },
    { match: ["colorectal", "colon", "rectal"], lineages: ["Colorectal"] },
    { match: ["lung", "nsclc", "sclc"], lineages: ["Lung"] },
    { match: ["breast"], lineages: ["Breast"] },
    { match: ["ovary", "ovarian"], lineages: ["Ovary"] },
    { match: ["melanoma", "skin"], lineages: ["Skin"] },
    { match: ["lymphoma", "leukemia", "lymphocyte"], lineages: ["Lymphocyte"] },
    { match: ["retinoblastoma", "eye"], lineages: ["Eye"] },
    { match: ["adrenal", "adrenocortical"], lineages: ["Adrenal Gland"] },
    { match: ["head and neck", "oral"], lineages: ["Head and Neck"] },
    { match: ["uterus", "uterine", "endometrial"], lineages: ["Uterus"] },
  ];

  function sortFormatRows(rows) {
    return rows.slice().sort((a, b) => {
      const ia = FORMAT_ORDER.indexOf(a.format);
      const ib = FORMAT_ORDER.indexOf(b.format);
      const ra = ia === -1 ? 99 : ia;
      const rb = ib === -1 ? 99 : ib;
      if (ra !== rb) return ra - rb;
      return String(a.format).localeCompare(String(b.format));
    });
  }

  function sortAllCatalogRows(rows) {
    return rows.slice().sort((a, b) => {
      if (a.lineage === "All lineages" && b.lineage !== "All lineages") return -1;
      if (b.lineage === "All lineages" && a.lineage !== "All lineages") return 1;
      const cmp = String(a.lineage).localeCompare(String(b.lineage));
      if (cmp !== 0) return cmp;
      const ia = FORMAT_ORDER.indexOf(a.format);
      const ib = FORMAT_ORDER.indexOf(b.format);
      const ra = ia === -1 ? 99 : ia;
      const rb = ib === -1 ? 99 : ib;
      if (ra !== rb) return ra - rb;
      return String(a.format).localeCompare(String(b.format));
    });
  }

  function buildSortedLineages(formats) {
    const raw = Array.isArray(formats?.lineages) ? formats.lineages : [];
    const uniqueOthers = Array.from(new Set(raw.filter((l) => l && l !== "All lineages")))
      .sort((a, b) => String(a).localeCompare(String(b)));
    return ["All lineages", ...uniqueOthers];
  }

  function suggestLineagesForDisease(disease, availableLineages) {
    const norm = String(disease || "").toLowerCase().trim();
    if (!norm) return [];
    const availSet = new Set(availableLineages);
    const hits = [];
    for (const rule of DISEASE_LINEAGE_HINTS) {
      if (rule.match.some((kw) => norm.includes(kw))) {
        for (const lin of rule.lineages) {
          if (availSet.has(lin) && !hits.includes(lin)) hits.push(lin);
        }
      }
    }
    if (!hits.length) {
      for (const lin of availableLineages) {
        if (lin !== "All lineages" && (norm.includes(lin.toLowerCase()) || lin.toLowerCase().includes(norm))) {
          hits.push(lin);
        }
      }
    }
    return hits;
  }

  function buildWarningsText(row) {
    const parts = [];
    if (row.known < 5) parts.push(`<5 known (n=${row.known})`);
    if (row.outcomeFlags > 0) parts.push(`${row.outcomeFlags} outcome flag — check source caveats`);
    return parts.join("; ");
  }

  function buildCsv(rows, ui) {
    const headers = [
      "Lineage",
      "Format",
      "Records",
      "Unique model IDs",
      "Unresolved",
      "Complete / known",
      "Completion",
      "Warnings",
      "Catalog snapshot",
    ];
    const lines = [headers.map((h) => ui.escapeCsvCell(h)).join(",")];
    for (const r of rows) {
      const cells = [
        r.lineage,
        r.format,
        r.records,
        r.uniqueModels,
        r.unresolved,
        r.completeKnown,
        r.completion || "No known outcomes",
        buildWarningsText(r) || "None",
        r.snapshot,
      ];
      lines.push(cells.map((c) => ui.escapeCsvCell(c)).join(","));
    }
    return lines.join("\n");
  }

  function renderWarningBadges(row, ui) {
    const nodes = [];
    if (row.known < 5) {
      nodes.push(ui.badge(`<5 known (n=${row.known})`, "warning"));
    }
    if (row.outcomeFlags > 0) {
      const label = row.outcomeFlags === 1
        ? "1 outcome flag — check source caveats"
        : `${row.outcomeFlags} outcome flags — check source caveats`;
      nodes.push(ui.badge(label, "fail"));
    }
    return nodes;
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Culture Expansion Baseline",
    slot: "summary",
    category: "Culture & Growth",
    variants: [
      { id: "bars-dashboard", label: "Completion Bars Dashboard" },
      { id: "data-table", label: "Full Format Table" },
    ],
    defaultVariant: "bars-dashboard",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let externalVariant = initialCtx.variant || "bars-dashboard";
      let activeMode = externalVariant;
      let selectedLineage = "All lineages";
      let showAllRows = false;
      let statusMessage = "";
      let unmounted = false;

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-culture-panel",
        "aria-label": "Culture expansion baseline across verified patient-derived catalog",
      });
      container.replaceChildren(root);

      function render() {
        if (unmounted) return;
        const { ui, data, uid, state } = currentCtx;
        const { el, badge } = ui;
        const formats = data?.formats;
        if (!formats || !formats.overall) {
          root.replaceChildren(
            el("p", { className: "p3-empty-note" }, "Culture outcome baseline data is unavailable.")
          );
          return;
        }

        const overall = formats.overall;
        const lineages = buildSortedLineages(formats);
        if (!lineages.includes(selectedLineage)) {
          selectedLineage = "All lineages";
        }

        const focusDisease = state?.get ? state.get().selectedDisease : "";
        const suggestedLineages = suggestLineagesForDisease(focusDisease, lineages);

        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("div", { className: "p3-panel-kicker-row" },
              badge("Verified Direct-Patient Catalog", "verified"),
              el("span", { className: "p3-snapshot-tag" }, `Snapshot: ${overall.snapshot}`)
            ),
            el("h2", { className: "p3-panel-title" }, "Culture Expansion Baseline"),
            el("p", { className: "p3-panel-subtitle" },
              "Long-term expansion outcomes across verified direct-patient cultures (separate from PedDep cell-line screens)."
            )
          ),
          el("div", { className: "p3-mode-switch", role: "group", "aria-label": "Culture baseline view mode" },
            el("button", {
              type: "button",
              className: "p3-mode-btn",
              "aria-pressed": String(activeMode === "bars-dashboard"),
              onClick: () => {
                activeMode = "bars-dashboard";
                statusMessage = "";
                render();
              },
            }, "Completion Bars Dashboard"),
            el("button", {
              type: "button",
              className: "p3-mode-btn",
              "aria-pressed": String(activeMode === "data-table"),
              onClick: () => {
                activeMode = "data-table";
                statusMessage = "";
                render();
              },
            }, "Full Format Table")
          )
        );

        const kpiStrip = el("div", {
          className: "p3-kpi-strip",
          "aria-label": "Global catalog baseline metrics",
        },
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "Known Completion"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } },
            `${overall.complete} of ${overall.known} (${overall.completion || "83.5%"})`
          ),
          el("span", { className: "p3-kpi-sub p3-num", style: { fontVariantNumeric: "tabular-nums" } },
            `${overall.snapshot} snapshot · ${overall.unresolved} unresolved excluded`
          )
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "Unresolved Outcomes"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(overall.unresolved)),
          el("span", { className: "p3-kpi-sub" }, "Outside completion denominator")
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "Verified Records"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(overall.records)),
          el("span", { className: "p3-kpi-sub" }, "Direct-patient culture entries")
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "Unique Model IDs"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(overall.uniqueModels)),
          el("span", { className: "p3-kpi-sub" }, `Snapshot ${overall.snapshot}`)
        ));

        const lineageSelectId = uid("lineage-select");
        const lineageSelect = el("select", {
          id: lineageSelectId,
          value: selectedLineage,
          onChange: (ev) => {
            selectedLineage = ev.target.value || "All lineages";
            statusMessage = "";
            render();
          },
        }, ...lineages.map((lin) => el("option", { value: lin, selected: lin === selectedLineage }, lin)));
        lineageSelect.value = selectedLineage;

        const controlsBar = el("div", { className: "p3-controls-bar" },
          el("div", { className: "p3-control-group" },
            el("label", { htmlFor: lineageSelectId, className: "p3-control-label" }, "Catalog lineage"),
            lineageSelect
          )
        );

        if (focusDisease) {
          const hintRow = el("div", { className: "p3-disease-hint" },
            el("span", { className: "p3-hint-text" }, `Focus disease (${focusDisease}):`),
            ...(suggestedLineages.length
              ? suggestedLineages.map((lin) =>
                el("button", {
                  type: "button",
                  className: `cme-btn ${selectedLineage === lin ? "cme-btn-primary" : "cme-btn-secondary"} p3-chip-btn`,
                  onClick: () => {
                    selectedLineage = selectedLineage === lin ? "All lineages" : lin;
                    render();
                  },
                }, selectedLineage === lin ? `Showing ${lin} ×` : `Filter to ${lin}`)
              )
              : [el("span", { className: "p3-hint-muted" }, "Catalog groups direct-patient models by tissue lineage rather than cancer subtype.")])
          );
          controlsBar.appendChild(hintRow);
        }

        const lineageRows = sortFormatRows(formats.byLineage.get(selectedLineage) || []);
        let bodyNode;

        if (activeMode === "data-table") {
          const allToggleId = uid("show-all-rows");
          const allToggle = el("input", {
            id: allToggleId,
            type: "checkbox",
            checked: showAllRows,
            onChange: (ev) => {
              showAllRows = Boolean(ev.target.checked);
              statusMessage = "";
              render();
            },
          });

          const tableRows = showAllRows
            ? sortAllCatalogRows(formats.rows)
            : lineageRows;

          const tableToolbar = el("div", { className: "p3-table-toolbar" },
            el("label", { htmlFor: allToggleId, className: "p3-checkbox-label" },
              allToggle,
              el("span", null, `Show all ${formats.rows.length} lineage × format rows`)
            ),
            el("div", { className: "p3-table-actions" },
              el("span", { className: "p3-result-count p3-num", style: { fontVariantNumeric: "tabular-nums" } },
                `Showing ${tableRows.length} row${tableRows.length === 1 ? "" : "s"}`
              ),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  const csv = buildCsv(tableRows, ui);
                  const slug = showAllRows ? "all-rows" : selectedLineage.toLowerCase().replace(/[^a-z0-9]+/g, "-");
                  ui.downloadText(`cme-culture-outcomes-${slug}.csv`, csv, "text/csv;charset=utf-8");
                  statusMessage = `Exported ${tableRows.length} culture outcome rows to CSV.`;
                  render();
                },
              }, "Download CSV")
            )
          );

          const tbody = el("tbody", null,
            ...tableRows.map((row) => {
              const warningBadges = renderWarningBadges(row, ui);
              const pctLabel = row.completion || "No known outcomes";
              return el("tr", null,
                el("th", { scope: "row" }, row.lineage),
                el("td", null, row.format),
                el("td", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(row.records)),
                el("td", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(row.uniqueModels)),
                el("td", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, String(row.unresolved)),
                el("td", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, row.completeKnown),
                el("td", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, pctLabel),
                el("td", { className: "p3-warn-cell" },
                  ...(warningBadges.length ? warningBadges : [el("span", { className: "p3-muted" }, "—")])
                ),
                el("td", null, row.snapshot)
              );
            })
          );

          const table = el("table", {
            className: "p3-table",
            "aria-label": "Verified catalog culture outcomes by lineage and format",
          },
          el("thead", null,
            el("tr", null,
              el("th", { scope: "col" }, "Lineage"),
              el("th", { scope: "col" }, "Format"),
              el("th", { scope: "col" }, "Records"),
              el("th", { scope: "col" }, "Unique IDs"),
              el("th", { scope: "col" }, "Unresolved"),
              el("th", { scope: "col" }, "Complete / known"),
              el("th", { scope: "col" }, "Completion"),
              el("th", { scope: "col" }, "Warnings"),
              el("th", { scope: "col" }, "Snapshot")
            )
          ),
          tbody);

          bodyNode = el("div", { className: "p3-table-section" },
            tableToolbar,
            statusMessage ? el("p", { className: "p3-status-msg", role: "status" }, statusMessage) : null,
            el("div", { className: "p3-table-wrap" }, table)
          );
        } else {
          const cards = lineageRows.map((row) => {
            const pct = Number.isFinite(row.completionPct) ? Math.max(0, Math.min(100, row.completionPct)) : 0;
            const warningBadges = renderWarningBadges(row, ui);
            const hasKnown = row.known > 0;
            return el("article", {
              className: `p3-format-row${row.format === "All formats" ? " is-overall" : ""}`,
              dataset: {
                format: row.format,
                flagged: row.outcomeFlags > 0 ? "true" : undefined,
              },
            },
            el("div", { className: "p3-format-head" },
              el("div", { className: "p3-format-title-wrap" },
                el("strong", { className: "p3-format-name" }, row.format),
                row.format === "All formats" ? badge("Lineage Total", "info") : null
              ),
              el("span", { className: "p3-format-rate p3-num", style: { fontVariantNumeric: "tabular-nums" } },
                hasKnown ? `${row.completion} (${row.completeKnown})` : `No known outcomes (${row.completeKnown})`
              )
            ),
            el("div", {
              className: "p3-progress-track",
              role: "progressbar",
              "aria-label": `${row.lineage} ${row.format} completion rate`,
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(pct),
            },
            el("div", {
              className: `p3-progress-fill${!hasKnown ? " is-empty" : row.known < 5 ? " is-low-n" : ""}`,
              style: { width: `${pct}%` },
            })),
            el("div", { className: "p3-format-metrics p3-num", style: { fontVariantNumeric: "tabular-nums" } },
              el("span", null, `Records: ${row.records}`),
              el("span", null, `Unique IDs: ${row.uniqueModels}`),
              el("span", null, `Unresolved: ${row.unresolved}`)
            ),
            warningBadges.length
              ? el("div", { className: "p3-format-warnings" }, ...warningBadges)
              : null
            );
          });

          bodyNode = el("div", { className: "p3-bars-grid" },
            ...(cards.length ? cards : [el("p", { className: "p3-empty-note" }, "No culture format rows found for this lineage.")])
          );
        }

        const caveat = el("p", { className: "p3-caveat-note" },
          `Scope caveat (${overall.snapshot}): ${overall.complete} of ${overall.known} known outcomes completed (${overall.completion}). The ${overall.unresolved} unresolved records are excluded. The verified catalog cannot estimate success starting from fresh tissue. Records lack stage/passage dates, model IDs may recur across records and formats, “Adherent” does not confirm 2D vs. 3D dimensionality, and outcome flags mark disagreements with the separate expansion field.`
        );

        root.replaceChildren(header, kpiStrip, controlsBar, bodyNode, caveat);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          const nextExternalVariant = nextCtx.variant || "bars-dashboard";
          if (nextExternalVariant !== externalVariant) {
            externalVariant = nextExternalVariant;
            activeMode = nextExternalVariant;
          }
          render();
        },
        unmount() {
          unmounted = true;
          container.replaceChildren();
        },
      };
    },

    validate({ data, variant, host }) {
      const formats = data?.formats;
      if (!formats || !formats.overall) {
        return { ok: false, reason: "Missing formats.overall baseline in ctx.data." };
      }
      const ov = formats.overall;
      if (ov.records !== 650 || ov.complete !== 462 || ov.known !== 553 || ov.unresolved !== 97) {
        return { ok: false, reason: `Unexpected formats.overall counts (${ov.complete}/${ov.known}, ${ov.records} records).` };
      }
      if (!Array.isArray(formats.rows) || formats.rows.length !== 77) {
        return { ok: false, reason: `Expected 77 lineage × format rows, got ${formats.rows?.length || 0}.` };
      }
      const panel = host?.querySelector(".p3-culture-panel");
      if (!panel) {
        return { ok: false, reason: "Missing .p3-culture-panel root element." };
      }
      if (variant === "data-table") {
        const rows = panel.querySelectorAll(".p3-table tbody tr");
        if (!rows.length) {
          return { ok: false, reason: "Full format table rendered 0 rows." };
        }
      } else {
        const cards = panel.querySelectorAll(".p3-bars-grid .p3-format-row");
        const fills = panel.querySelectorAll(".p3-progress-fill");
        if (!cards.length || !fills.length) {
          return { ok: false, reason: "Completion bars dashboard rendered no format cards or progress bars." };
        }
      }
      if (!panel.querySelector(".p3-caveat-note")) {
        return { ok: false, reason: "Missing .p3-caveat-note scope disclaimer." };
      }
      return { ok: true };
    },
  });
})();
