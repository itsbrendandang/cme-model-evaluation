(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before registering p4-drug-heatmap.");
  }

  const SIGNED_RAMP = [
    ["#285890", "#ffffff"],
    ["#c5d8ee", "#24232c"],
    ["#f3f3f6", "#24232c"],
    ["#f6cfbf", "#24232c"],
    ["#a83c18", "#ffffff"],
  ];

  const TIER_NAMES = [
    "Strong sensitivity",
    "Moderate sensitivity",
    "Near average",
    "Moderate resistance",
    "Strong resistance",
  ];

  const TIGHT_BREAKS = [-0.75, -0.25, 0.25, 0.75];
  const STANDARD_BREAKS = [-1.0, -0.5, 0.5, 1.0];
  const RANK_BAR_DOMAIN = 2.2;

  function breaksForVariant(variant, rankedBandMode) {
    if (variant === "standard-bands") return STANDARD_BREAKS;
    if (variant === "ranked-cards" && rankedBandMode === "standard") return STANDARD_BREAKS;
    return TIGHT_BREAKS;
  }

  function getSignedStep(value, breaks, formatNum) {
    const idx = breaks.filter((b) => value >= b).length;
    const [bg, fg] = SIGNED_RAMP[idx];
    let rangeLabel = "";
    if (idx === 0) {
      rangeLabel = `< ${formatNum(breaks[0], 2)}`;
    } else if (idx === breaks.length) {
      rangeLabel = `≥ ${formatNum(breaks[idx - 1], 2)}`;
    } else {
      rangeLabel = `${formatNum(breaks[idx - 1], 2)} to ${formatNum(breaks[idx], 2)}`;
    }
    return {
      index: idx,
      bg,
      fg,
      tier: TIER_NAMES[idx],
      rangeLabel,
    };
  }

  function findFocusRow(rows, data, focusDisease) {
    if (!focusDisease || !Array.isArray(rows) || !rows.length) return null;
    const normFocus = data.normalizeDisease(focusDisease).replace(/\bewings\b/g, "ewing");
    const exact = rows.find((r) => {
      const normRow = data.normalizeDisease(r.cancerType).replace(/\bewings\b/g, "ewing");
      return normRow === normFocus;
    });
    if (exact) return exact;
    return rows.find((r) => data.matchDisease(r.cancerType, focusDisease)) || null;
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(String(val));
    }
    return String(val).replace(/["\\]/g, "\\$&");
  }

  function rankDrugsForRow(row, drugs) {
    const ranked = drugs.map((drug) => ({
      drug,
      z: row.scores[drug],
    }));
    ranked.sort((a, b) => (a.z - b.z) || a.drug.localeCompare(b.drug));
    return ranked;
  }

  CME.registerFeature({
    id: "p4-drug-heatmap",
    prototype: "p4_discovery_studio",
    title: "Virtual Drug Screening Heatmap",
    slot: "secondary",
    category: "Drug Screening",
    variants: [
      { id: "tight-bands", label: "Tight Bands (±0.25 / ±0.75)" },
      { id: "standard-bands", label: "Standard Bands (±0.50 / ±1.00)" },
      { id: "ranked-cards", label: "Ranked Sensitivity Cards" },
    ],
    defaultVariant: "tight-bands",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let searchQuery = "";
      let rankedBandMode = "tight";
      let selectedCell = null;
      let lastGlobalDisease = initialCtx.state?.get?.().selectedDisease || "";
      let renderedVariant = ctx.variant;

      let rootEl = null;
      let focusControlsHost = null;
      let legendHost = null;
      let focusStripHost = null;
      let toolbarMetaHost = null;
      let searchInputEl = null;
      let focusSelectEl = null;
      let mainViewHost = null;
      let inspectorHost = null;

      function buildHeader() {
        const { el, badge } = ctx.ui;
        focusControlsHost = el("div", { className: "p4-focus-bar" });
        return el("header", { className: "p4-module-head" },
          el("div", { className: "p4-module-head-top" },
            el("div", { className: "p4-module-title-row" },
              badge("Computer prediction · GDSC2 v8.5", "predicted"),
              el("h2", { className: "p4-module-title" }, "Predicted Drug Sensitivity (GDSC2 v8.5)")
            ),
            focusControlsHost
          ),
          el("p", { className: "p4-module-sub" },
            "Computer-predicted response across 24 cancer types and 25 drugs. Negative blue scores mean a drug looks more effective in lab cell lines; positive orange scores mean weaker effect."
          )
        );
      }

      function renderFocusControls(selectedDisease, matchCount) {
        if (!focusControlsHost) return;
        const { el, badge } = ctx.ui;
        const items = [];
        if (selectedDisease) {
          const matchText = typeof matchCount === "number"
            ? (matchCount === 0 ? " (Not documented in GDSC2 v8.5)" : ` (${matchCount} match${matchCount === 1 ? "" : "es"})`)
            : "";
          items.push(
            badge(`Disease focus: ${selectedDisease}${matchText}`, matchCount === 0 ? "unknown" : "info"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Clear disease focus")
          );
        } else {
          items.push(
            el("span", { className: "p4-focus-hint" }, "Click any cancer type row to sync global disease focus.")
          );
        }
        focusControlsHost.replaceChildren(...items);
      }

      function renderLegend(breaks) {
        if (!legendHost) return;
        const { el, badge, formatNum } = ctx.ui;

        const steps = el("div", { className: "p4-legend-steps" },
          ...SIGNED_RAMP.map(([bg, fg], idx) => {
            let cutoff;
            if (idx === 0) cutoff = `< ${formatNum(breaks[0], 2)}`;
            else if (idx === breaks.length) cutoff = `≥ ${formatNum(breaks[idx - 1], 2)}`;
            else cutoff = `${formatNum(breaks[idx - 1], 2)} to ${formatNum(breaks[idx], 2)}`;
            return el("span", {
              className: "p4-legend-step",
              style: { backgroundColor: bg, color: fg },
            }, `${TIER_NAMES[idx]} (${cutoff})`);
          })
        );

        legendHost.replaceChildren(
          el("div", { className: "p4-legend-head" },
            badge("Computer prediction · GDSC2 v8.5", "predicted"),
            el("strong", null, "Predicted mean z-score (GDSC2 v8.5, not measured per patient; negative blue = stronger predicted effect)")
          ),
          el("p", { className: "p4-reading-guide" },
            "How to read: Blue (negative) = drug looks more effective · Gray (near 0) = average · Orange (positive) = drug looks less effective."
          ),
          steps,
          el("p", { className: "p4-legend-disclosure" },
            "25 drugs with held-out Spearman ≥ 0.3, chosen for lowest predicted z across cancer types. Not validated for patient treatment decisions."
          )
        );
      }

      function resolveActiveCell(visibleRows, drugs, selectedDisease) {
        if (!visibleRows.length || !drugs.length) return null;

        if (selectedCell) {
          const existingRow = visibleRows.find((r) => r.cancerType === selectedCell.cancerType);
          if (existingRow && Object.hasOwn(existingRow.scores, selectedCell.drug)) {
            return {
              row: existingRow,
              drug: selectedCell.drug,
              z: existingRow.scores[selectedCell.drug],
            };
          }
        }

        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const targetRow = (selectedDisease && findFocusRow(visibleRows, ctx.data, selectedDisease))
          || findFocusRow(visibleRows, ctx.data, focusDisease)
          || visibleRows[0];

        const ranked = rankDrugsForRow(targetRow, drugs);
        return {
          row: targetRow,
          drug: ranked[0].drug,
          z: ranked[0].z,
        };
      }

      function renderFocusStrip(rows, drugs, selectedDisease, activeCell) {
        if (!focusStripHost) return;
        const { el, formatNum } = ctx.ui;
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const focusRow = findFocusRow(rows, ctx.data, focusDisease);

        const activeQuickDrug = (typeof document !== "undefined" && focusStripHost.contains(document.activeElement))
          ? document.activeElement?.dataset?.quickDrug || null
          : null;

        if (!focusRow) {
          focusStripHost.replaceChildren(
            el("div", { className: "p4-drug-focus-missing" },
              el("strong", null, `Focus cancer: ${focusDisease} · Not documented in GDSC2 v8.5`),
              " (no matching group across the 24 cancer types × 25 drugs; missing coverage is not zero). Explore all 24 screened groups below."
            )
          );
          return;
        }

        const ranked = rankDrugsForRow(focusRow, drugs);
        const top3 = ranked.slice(0, 3);
        const worst = ranked.length ? ranked[ranked.length - 1] : null;

        focusStripHost.replaceChildren(
          el("div", { className: "p4-drug-focus-head" },
            el("strong", { className: "p4-drug-focus-title" },
              `Most responsive predictions for ${focusRow.cancerType} (negative = stronger predicted effect)`
            ),
            el("span", { className: "p4-drug-focus-caveat" },
              "Computer prediction in cell lines — not measured per patient."
            )
          ),
          el("div", {
            className: "p4-drug-focus-actions",
            role: "group",
            "aria-label": `Top predicted sensitivities for ${focusRow.cancerType}`,
          },
          ...top3.map((item, idx) => {
            const isActive = Boolean(
              activeCell &&
              activeCell.row.cancerType === focusRow.cancerType &&
              activeCell.drug === item.drug
            );
            return el("button", {
              type: "button",
              className: `p4-drug-quick-btn${isActive ? " is-active" : ""}`,
              dataset: { quickDrug: item.drug },
              "aria-pressed": String(isActive),
              "aria-label": `${item.drug} (${formatNum(item.z, 2)}) — rank #${idx + 1} lowest predicted z for ${focusRow.cancerType}`,
              onClick: () => {
                const q = searchQuery.trim().toLowerCase();
                if (renderedVariant !== "ranked-cards" && q && !focusRow.cancerType.toLowerCase().includes(q)) {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                }
                selectedCell = { cancerType: focusRow.cancerType, drug: item.drug };
                renderContent();
              },
            }, `${item.drug} (${formatNum(item.z, 2)})`);
          }),
          worst ? el("span", { className: "p4-drug-focus-contrast" },
            `Least responsive: ${worst.drug} (${formatNum(worst.z, 2)})`
          ) : null)
        );

        if (activeQuickDrug) {
          const btn = focusStripHost.querySelector(
            `button.p4-drug-quick-btn[data-quick-drug="${escapeAttr(activeQuickDrug)}"]`
          );
          btn?.focus?.({ preventScroll: true });
        }
      }

      function renderInspector(activeCell, drugs, breaks, selectedDisease) {
        if (!inspectorHost) return;
        const { el, badge, formatNum } = ctx.ui;

        if (!activeCell) {
          inspectorHost.replaceChildren(
            el("div", { className: "p4-inspector-empty" },
              el("h3", null, "Drug Prediction Inspector"),
              el("p", null, "Click any heatmap cell, quick-inspect pill, or ranked card to inspect its predicted mean z-score, sensitivity tier, and within-cancer rank.")
            )
          );
          return;
        }

        const { row, drug, z } = activeCell;
        const step = getSignedStep(z, breaks, formatNum);
        const ranked = rankDrugsForRow(row, drugs);
        const rankIdx = ranked.findIndex((item) => item.drug === drug);
        const rankNum = rankIdx >= 0 ? rankIdx + 1 : 1;
        const isCurrentFocus = Boolean(selectedDisease && ctx.data.matchDisease(row.cancerType, selectedDisease));
        const takeaway = step.index <= 1
          ? `Ranks #${rankNum} of ${drugs.length} drugs for ${row.cancerType} — predicted more effective than average in lab cell lines.`
          : (step.index === 2
              ? `Ranks #${rankNum} of ${drugs.length} drugs for ${row.cancerType} — predicted near-average response in lab cell lines.`
              : `Ranks #${rankNum} of ${drugs.length} drugs for ${row.cancerType} — predicted less effective (more resistant) than average in lab cell lines.`);

        inspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, "Drug Prediction Inspector · GDSC2 v8.5"),
              el("h3", { className: "p4-inspector-title" }, `${drug}`),
              el("div", { className: "p4-inspector-meta" }, row.cancerType)
            ),
            el("div", { className: "p4-inspector-meta" },
              badge("Computer prediction · Not measured per patient", "predicted"),
              el("span", {
                className: "p4-tier-pill",
                style: { backgroundColor: step.bg, color: step.fg },
              }, step.tier)
            )
          ),
          el("p", { className: "p4-inspector-summary" }, takeaway),
          el("div", { className: "p4-kv-grid" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Cancer Type"),
              el("strong", null, row.cancerType)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Compound"),
              el("strong", null, drug)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Predicted mean z-score"),
              el("strong", null, `${formatNum(z, 2)} (${step.rangeLabel})`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Sensitivity Tier"),
              el("strong", null, step.tier)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Within-cancer rank"),
              el("strong", null, `#${rankNum} of ${drugs.length} (rank #1 = lowest z)`)
            )
          ),
          el("p", { className: "p4-inspector-note p4-legend-note" },
            "Model-predicted mean z-score across drugs with held-out Spearman ≥ 0.3. Not measured per patient and not validated for clinical treatment."
          ),
          el("div", { className: "p4-inspector-actions" },
            el("button", {
              type: "button",
              className: `cme-btn ${isCurrentFocus ? "cme-btn-primary" : "cme-btn-secondary"}`,
              "aria-pressed": String(isCurrentFocus),
              onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
            }, isCurrentFocus ? `Focused: ${row.cancerType}` : `Focus ${row.cancerType}`)
          )
        );
      }

      function buildMatrixShell() {
        const { el } = ctx.ui;
        const searchId = ctx.uid("drug-search");

        searchInputEl = el("input", {
          id: searchId,
          type: "search",
          className: "p4-search-input",
          value: searchQuery,
          placeholder: "Filter cancer types…",
          "aria-label": "Filter cancer types in virtual drug screening heatmap",
          onInput: (ev) => {
            searchQuery = ev.target.value;
            renderContent();
          },
        });

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Filter cancer types"),
            searchInputEl
          ),
          toolbarMetaHost
        );

        legendHost = el("div", { className: "p4-legend", dataset: { p4DrugLegend: "true" } });
        focusStripHost = el("section", { className: "p4-drug-focus-strip", "aria-label": "Focus cancer top drug predictions" });
        mainViewHost = el("div", { className: "p4-drug-view" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Drug Prediction Inspector" });

        return el("div", { className: "p4-drug-matrix-shell" },
          toolbar,
          legendHost,
          focusStripHost,
          el("div", { className: "p4-drug-workspace" }, mainViewHost, inspectorHost)
        );
      }

      function buildRankedShell() {
        const { el } = ctx.ui;
        const selectId = ctx.uid("drug-focus-select");
        const bandId = ctx.uid("drug-band-select");
        const rows = ctx.data?.screening?.rows || [];

        focusSelectEl = el("select", {
          id: selectId,
          className: "p4-focus-select",
          "aria-label": "Select cancer type for ranked sensitivity cards",
          onChange: (ev) => ctx.state.set({ selectedDisease: ev.target.value }),
        },
        el("option", { value: "" }, "— Choose a GDSC2 cancer type —"),
        ...rows.map((r) => el("option", { value: r.cancerType }, r.cancerType)));

        const bandSelect = el("select", {
          id: bandId,
          className: "p4-band-select",
          "aria-label": "Choose z-score band scale",
          onChange: (ev) => {
            rankedBandMode = ev.target.value === "standard" ? "standard" : "tight";
            renderContent();
          },
        },
        el("option", { value: "tight", selected: rankedBandMode === "tight" }, "Tight Bands (±0.25 / ±0.75)"),
        el("option", { value: "standard", selected: rankedBandMode === "standard" }, "Standard Bands (±0.50 / ±1.00)"));

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: selectId }, "Cancer type"),
            focusSelectEl
          ),
          el("div", { className: "p4-control" },
            el("label", { htmlFor: bandId }, "Tier scale"),
            bandSelect
          ),
          toolbarMetaHost
        );

        legendHost = el("div", { className: "p4-legend", dataset: { p4DrugLegend: "true" } });
        focusStripHost = el("section", { className: "p4-drug-focus-strip", "aria-label": "Focus cancer top drug predictions" });
        mainViewHost = el("div", { className: "p4-drug-view" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Drug Prediction Inspector" });

        return el("div", { className: "p4-drug-ranked-shell" },
          toolbar,
          legendHost,
          focusStripHost,
          el("div", { className: "p4-drug-workspace" }, mainViewHost, inspectorHost)
        );
      }

      function renderMatrixView(rows, drugs, breaks, selectedDisease) {
        const { el, formatNum } = ctx.ui;
        const q = searchQuery.trim().toLowerCase();
        const visibleRows = q ? rows.filter((r) => r.cancerType.toLowerCase().includes(q)) : rows;
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const pinRow = findFocusRow(visibleRows, ctx.data, focusDisease);
        const orderedRows = pinRow
          ? [pinRow, ...visibleRows.filter((r) => r !== pinRow)]
          : visibleRows;

        const matchCount = selectedDisease
          ? rows.filter((r) => ctx.data.matchDisease(r.cancerType, selectedDisease)).length
          : 0;
        renderFocusControls(selectedDisease, matchCount);

        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = `Showing ${orderedRows.length} of ${rows.length} cancer types × ${drugs.length} drugs`;
        }

        const activeCell = resolveActiveCell(orderedRows, drugs, selectedDisease);
        renderFocusStrip(rows, drugs, selectedDisease, activeCell);

        const activeFocusedCell = (typeof document !== "undefined" && mainViewHost.contains(document.activeElement))
          ? {
              cancer: document.activeElement?.dataset?.cancer || null,
              drug: document.activeElement?.dataset?.drug || null,
              rowBtn: document.activeElement?.dataset?.cancerRow || null,
            }
          : null;

        if (!orderedRows.length) {
          mainViewHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, `No GDSC2 cancer types matched "${searchQuery.trim()}".`),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                  renderContent();
                },
              }, "Reset search")
            )
          );
          renderInspector(null, drugs, breaks, selectedDisease);
          return;
        }

        const scrollHint = el("div", {
          className: "p4-scroll-hint",
          dataset: { p4ScrollHint: "true" },
        }, `Scroll right to see all ${drugs.length} drugs → · Blue (negative) = stronger predicted effect`);

        const thead = el("thead", null,
          el("tr", null,
            el("th", { scope: "col", className: "p4-sticky-col" }, "Cancer type"),
            ...drugs.map((drug) => el("th", { scope: "col", className: "p4-drug-col-head" }, drug))
          )
        );

        const tbody = el("tbody", null,
          ...orderedRows.map((row) => {
            const isPinned = Boolean(pinRow && row === pinRow);
            const isMatch = Boolean(selectedDisease && ctx.data.matchDisease(row.cancerType, selectedDisease));
            const rowClasses = [
              isPinned ? "is-focus-pinned" : "",
              isMatch ? "is-disease-match" : "",
            ].filter(Boolean).join(" ");

            return el("tr", { className: rowClasses || undefined },
              el("th", { scope: "row", className: "p4-sticky-col" },
                el("button", {
                  type: "button",
                  className: "p4-row-btn",
                  dataset: { cancerRow: row.cancerType },
                  "aria-pressed": String(isMatch),
                  onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
                },
                el("span", { className: "p4-row-label" }, row.cancerType),
                isPinned ? el("span", { className: "p4-row-pill" }, "Focused") : null)
              ),
              ...drugs.map((drug) => {
                const z = row.scores[drug];
                const step = getSignedStep(z, breaks, formatNum);
                const isCellSelected = Boolean(activeCell && activeCell.row.cancerType === row.cancerType && activeCell.drug === drug);
                return el("td", { className: `p4-heat-cell${isCellSelected ? " is-cell-selected" : ""}` },
                  el("button", {
                    type: "button",
                    className: `p4-cell-btn${isCellSelected ? " is-selected is-selected-cell" : ""}`,
                    style: { backgroundColor: step.bg, color: step.fg },
                    dataset: {
                      cancer: row.cancerType,
                      drug,
                      z: String(z),
                    },
                    "aria-label": `${row.cancerType}, ${drug}: predicted mean z-score ${formatNum(z, 2)}, ${step.tier}`,
                    "aria-pressed": String(isCellSelected),
                    onClick: () => {
                      selectedCell = { cancerType: row.cancerType, drug };
                      renderContent();
                    },
                  }, formatNum(z, 2))
                );
              })
            );
          })
        );

        const heatScroll = el("div", {
          className: "p4-heat-scroll",
          tabindex: "0",
          "aria-label": "Scrollable virtual drug screening heatmap",
        }, el("table", { className: "p4-drug-table" }, thead, tbody));

        mainViewHost.replaceChildren(scrollHint, heatScroll);
        renderInspector(activeCell, drugs, breaks, selectedDisease);

        if (activeFocusedCell?.cancer && activeFocusedCell?.drug) {
          const btn = mainViewHost.querySelector(
            `button.p4-cell-btn[data-cancer="${escapeAttr(activeFocusedCell.cancer)}"][data-drug="${escapeAttr(activeFocusedCell.drug)}"]`
          );
          btn?.focus?.({ preventScroll: true });
        } else if (activeFocusedCell?.rowBtn) {
          const btn = mainViewHost.querySelector(
            `button.p4-row-btn[data-cancer-row="${escapeAttr(activeFocusedCell.rowBtn)}"]`
          );
          btn?.focus?.({ preventScroll: true });
        }
      }

      function renderRankedView(rows, drugs, breaks, selectedDisease) {
        const { el, formatNum } = ctx.ui;
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const matchedRow = findFocusRow(rows, ctx.data, focusDisease);

        renderFocusControls(selectedDisease, matchedRow ? 1 : 0);

        if (focusSelectEl) {
          focusSelectEl.value = matchedRow ? matchedRow.cancerType : "";
        }
        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = matchedRow
            ? `${matchedRow.cancerType} · ${drugs.length} compounds ranked`
            : `No GDSC2 group matched "${focusDisease}"`;
        }

        if (!matchedRow) {
          renderFocusStrip(rows, drugs, selectedDisease, null);
          const sampleRows = [
            findFocusRow(rows, ctx.data, "Ewing's Sarcoma") || rows[0],
            findFocusRow(rows, ctx.data, "Neuroblastoma") || rows[1],
            findFocusRow(rows, ctx.data, "Rhabdomyosarcoma") || rows[2],
          ].filter(Boolean);

          mainViewHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("h3", null, `No GDSC2 v8.5 screening row matched "${focusDisease}"`),
              el("p", null, "This screening matrix spans 24 cancer type groups across 25 compounds. Choose one of the 24 GDSC2 cancer types above or inspect a pediatric-relevant group below:"),
              el("div", { className: "p4-empty-actions" },
                ...sampleRows.map((r) =>
                  el("button", {
                    type: "button",
                    className: "cme-btn cme-btn-secondary",
                    onClick: () => ctx.state.set({ selectedDisease: r.cancerType }),
                  }, `Inspect ${r.cancerType}`)
                ),
                selectedDisease ? el("button", {
                  type: "button",
                  className: "cme-btn cme-btn-primary",
                  onClick: () => ctx.state.set({ selectedDisease: "" }),
                }, "Clear disease focus (default to Ewing's Sarcoma)") : null
              )
            )
          );
          renderInspector(null, drugs, breaks, selectedDisease);
          return;
        }

        const ranked = rankDrugsForRow(matchedRow, drugs);
        const activeCell = resolveActiveCell([matchedRow], drugs, selectedDisease);
        renderFocusStrip(rows, drugs, selectedDisease, activeCell);

        const activeFocusedDrug = (typeof document !== "undefined" && mainViewHost.contains(document.activeElement))
          ? document.activeElement?.dataset?.drug || null
          : null;

        const grid = el("div", { className: "p4-ranked-grid" },
          ...ranked.map((item, idx) => {
            const rankNum = idx + 1;
            const step = getSignedStep(item.z, breaks, formatNum);
            const isSelected = Boolean(activeCell && activeCell.drug === item.drug);
            const halfSpanPct = Math.min(50, (Math.abs(item.z) / RANK_BAR_DOMAIN) * 50);
            const barLeftPct = item.z < 0 ? (50 - halfSpanPct) : 50;

            return el("button", {
              type: "button",
              className: `p4-rank-card${isSelected ? " is-selected is-selected-row" : ""}`,
              dataset: {
                cancer: matchedRow.cancerType,
                drug: item.drug,
                z: String(item.z),
              },
              "aria-pressed": String(isSelected),
              "aria-label": `Rank #${rankNum} ${item.drug}: predicted mean z-score ${formatNum(item.z, 2)}, ${step.tier}`,
              onClick: () => {
                selectedCell = { cancerType: matchedRow.cancerType, drug: item.drug };
                renderContent();
              },
            },
            el("div", { className: "p4-rank-card-top" },
              el("span", { className: "p4-rank-num" }, `#${rankNum}`),
              el("strong", { className: "p4-rank-drug" }, item.drug),
              el("span", { className: "p4-rank-score" }, formatNum(item.z, 2))
            ),
            el("div", { className: "p4-rank-bar-wrap", "aria-hidden": "true" },
              el("div", {
                className: "p4-rank-bar-track",
                style: { position: "relative" },
              },
              el("span", {
                className: "p4-rank-zero",
                style: { position: "absolute", left: "50%", top: "0", bottom: "0" },
              }),
              el("span", {
                className: "p4-rank-bar-fill",
                style: {
                  position: "absolute",
                  left: `${barLeftPct.toFixed(1)}%`,
                  width: `${Math.max(1.5, halfSpanPct).toFixed(1)}%`,
                  top: "0",
                  bottom: "0",
                  backgroundColor: step.bg,
                  border: "1px solid rgba(36, 35, 44, 0.25)",
                },
              }))
            ),
            el("div", { className: "p4-rank-card-foot" },
              el("span", {
                className: "p4-tier-pill",
                style: { backgroundColor: step.bg, color: step.fg },
              }, step.tier)
            ));
          })
        );

        const axisNote = el("div", { className: "p4-rank-axis-header" },
          el("span", null, `← Stronger sensitivity (${formatNum(-RANK_BAR_DOMAIN, 2)})`),
          el("span", null, "Baseline (0.00)"),
          el("span", null, `Stronger resistance (+${formatNum(RANK_BAR_DOMAIN, 2)}) →`)
        );

        mainViewHost.replaceChildren(
          el("div", { className: "p4-ranked-header" },
            el("h3", null, `${matchedRow.cancerType} — 25 Compounds Ranked`),
            el("span", { className: "p4-ranked-sub" }, selectedDisease ? "Synced to global disease focus" : "Default focus: Ewing Sarcoma")
          ),
          axisNote,
          grid
        );
        renderInspector(activeCell, drugs, breaks, selectedDisease);

        if (activeFocusedDrug) {
          const btn = mainViewHost.querySelector(
            `button.p4-rank-card[data-drug="${escapeAttr(activeFocusedDrug)}"]`
          );
          btn?.focus?.({ preventScroll: true });
        }
      }

      function renderContent() {
        const scr = ctx.data?.screening || { drugs: [], rows: [] };
        const st = ctx.state?.get?.() || {};
        const selectedDisease = st.selectedDisease || "";
        const breaks = breaksForVariant(renderedVariant, rankedBandMode);

        renderLegend(breaks);
        if (renderedVariant === "ranked-cards") {
          renderRankedView(scr.rows, scr.drugs, breaks, selectedDisease);
        } else {
          renderMatrixView(scr.rows, scr.drugs, breaks, selectedDisease);
        }
      }

      function buildForVariant(variant) {
        renderedVariant = ["tight-bands", "standard-bands", "ranked-cards"].includes(variant)
          ? variant
          : "tight-bands";
        const shell = renderedVariant === "ranked-cards" ? buildRankedShell() : buildMatrixShell();
        rootEl.replaceChildren(buildHeader(), shell);
        renderContent();
      }

      rootEl = ctx.ui.el("div", { className: "p4-module p4-drug-module" });
      container.replaceChildren(rootEl);
      buildForVariant(ctx.variant);

      return {
        update(nextCtx) {
          ctx = nextCtx;
          const nextDisease = ctx.state?.get?.().selectedDisease || "";
          if (nextDisease !== lastGlobalDisease) {
            lastGlobalDisease = nextDisease;
            selectedCell = null;
          }
          const nextVariant = ["tight-bands", "standard-bands", "ranked-cards"].includes(ctx.variant)
            ? ctx.variant
            : "tight-bands";
          if (nextVariant !== renderedVariant) {
            buildForVariant(nextVariant);
          } else {
            renderContent();
          }
        },
        unmount() {
          rootEl = null;
          focusControlsHost = null;
          legendHost = null;
          focusStripHost = null;
          toolbarMetaHost = null;
          searchInputEl = null;
          focusSelectEl = null;
          mainViewHost = null;
          inspectorHost = null;
          selectedCell = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const scr = ctx?.data?.screening;
      if (!scr || !Array.isArray(scr.rows) || scr.rows.length !== 24 || !Array.isArray(scr.drugs) || scr.drugs.length !== 25) {
        return { ok: false, reason: `Expected 24×25 GDSC2 screening matrix, found ${scr?.rows?.length ?? 0}×${scr?.drugs?.length ?? 0}.` };
      }
      for (const row of scr.rows) {
        for (const drug of scr.drugs) {
          if (!Number.isFinite(row.scores?.[drug])) {
            return { ok: false, reason: `Non-finite z-score for '${row.cancerType}' / '${drug}'.` };
          }
        }
      }

      if (ctx.host) {
        const mod = ctx.host.querySelector(".p4-drug-module");
        if (!mod || !mod.textContent.trim()) {
          return { ok: false, reason: "Missing or empty .p4-drug-module DOM." };
        }
        const focusStrip = mod.querySelector(".p4-drug-focus-strip");
        if (!focusStrip || !focusStrip.textContent.trim()) {
          return { ok: false, reason: "Missing or empty .p4-drug-focus-strip." };
        }
        const legend = mod.querySelector('.p4-legend[data-p4-drug-legend="true"]');
        if (!legend) {
          return { ok: false, reason: "Missing .p4-legend[data-p4-drug-legend='true']." };
        }
        const legendText = legend.textContent;
        if (!legendText.includes("GDSC2 v8.5") || !legendText.includes("Predicted mean z-score")) {
          return { ok: false, reason: "Legend missing required GDSC2 v8.5 / Predicted mean z-score disclosure." };
        }
        const steps = legend.querySelectorAll(".p4-legend-step");
        if (steps.length !== 5) {
          return { ok: false, reason: `Expected 5 signed legend steps, found ${steps.length}.` };
        }
        if (!/[−-]?\d+\.\d{2}/.test(mod.textContent)) {
          return { ok: false, reason: "Expected 2-decimal formatted z-scores in rendered DOM." };
        }
        if (ctx.variant === "ranked-cards") {
          const cards = mod.querySelectorAll(".p4-ranked-grid .p4-rank-card");
          const emptyNotice = mod.querySelector(".p4-empty-notice");
          if (cards.length !== 25 && !emptyNotice) {
            return { ok: false, reason: `ranked-cards variant expected 25 .p4-rank-card items or .p4-empty-notice, found ${cards.length}.` };
          }
        } else {
          const hint = mod.querySelector('.p4-scroll-hint[data-p4-scroll-hint="true"]');
          const cells = mod.querySelectorAll(".p4-drug-table .p4-cell-btn");
          if (!hint) {
            return { ok: false, reason: "Heatmap variant missing horizontal scroll hint (.p4-scroll-hint)." };
          }
          if (!cells.length) {
            return { ok: false, reason: "Heatmap variant missing .p4-cell-btn matrix cells." };
          }
        }
      }

      return { ok: true };
    },
  });
})();
