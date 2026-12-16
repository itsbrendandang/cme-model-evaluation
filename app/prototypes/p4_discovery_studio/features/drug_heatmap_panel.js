(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before registering p4-drug-heatmap.");
  }

  // Single-hue clinical blue ramp, shared with the MetMap table: darker = stronger predicted effect (lower z).
  const SIGNED_RAMP = [
    ["#1B4573", "#FFFFFF"],
    ["#2E6BA8", "#FFFFFF"],
    ["#CBE0F5", "#0F2942"],
    ["#EBF3FA", "#1E3A5F"],
    ["#F8FAFC", "#334155"],
  ];
  const NO_DATA_STEP = ["#FFFFFF", "#6B7280"];

  const TIER_NAMES = [
    "Strongest predicted effect",
    "Stronger than average",
    "About average",
    "Weaker than average",
    "Weakest predicted effect",
  ];
  const TIER_SHORT = ["Strongest", "Stronger", "About average", "Weaker", "Weakest"];

  const TIGHT_BREAKS = [-0.75, -0.25, 0.25, 0.75];

  function getSignedStep(value, breaks, formatNum) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return { index: -1, bg: NO_DATA_STEP[0], fg: NO_DATA_STEP[1], tier: "No estimate recorded", rangeLabel: "no prediction" };
    }
    const idx = breaks.filter((b) => value >= b).length;
    const [bg, fg] = SIGNED_RAMP[idx];
    let rangeLabel = "";
    if (idx === 0) {
      rangeLabel = `below ${formatNum(breaks[0], 2)}`;
    } else if (idx === breaks.length) {
      rangeLabel = `${formatNum(breaks[idx - 1], 2)} or above`;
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

  // A tiny negative prediction would otherwise print as "−0.00".
  function scoreFormatter(formatNum) {
    return (value, decimals = 2) => {
      const tiny = typeof value === "number" && Math.abs(value) < 0.5 * Math.pow(10, -decimals);
      return formatNum(tiny ? 0 : value, decimals);
    };
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(String(val));
    }
    return String(val).replace(/["\\]/g, "\\$&");
  }

  function rankDrugsForRow(row, drugs) {
    const ranked = drugs
      .map((drug) => ({ drug, z: row.scores[drug] }))
      .filter((item) => Number.isFinite(item.z));
    ranked.sort((a, b) => (a.z - b.z) || a.drug.localeCompare(b.drug));
    return ranked;
  }

  CME.registerFeature({
    id: "p4-drug-heatmap",
    prototype: "p4_discovery_studio",
    title: "Estimated drug effects on cancer cells grown in a lab",
    slot: "secondary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let searchQuery = "";
      let selectedCell = null;
      let lastGlobalDisease = initialCtx.state?.get?.().selectedDisease || "";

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
              badge("Computer estimate · GDSC2 v8.5", "predicted"),
              el("h2", { className: "p4-module-title" }, "Estimated drug effects on cancer cells (GDSC2 v8.5)")
            ),
            focusControlsHost
          ),
          el("p", { className: "p4-module-sub" },
            "This chart estimates how strongly each drug could affect cancer cells grown in a lab dish. How to read it: each square is one drug and cancer type; darker blue and lower (more negative) scores mean a stronger predicted effect. A score below −1 counts as a predicted hit. These are computer estimates, not lab test results or results from patients, and are not medical advice."
          )
        );
      }

      function renderFocusControls(selectedDisease, matchCount) {
        if (!focusControlsHost) return;
        const { el, badge } = ctx.ui;
        const items = [];
        if (selectedDisease) {
          const matchText = typeof matchCount === "number"
            ? (matchCount === 0 ? " · not in this prediction set" : (matchCount > 1 ? ` · ${matchCount} matching rows` : ""))
            : "";
          items.push(
            badge(`Cancer focus: ${selectedDisease}${matchText}`, matchCount === 0 ? "unknown" : "info"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Clear focus")
          );
        } else {
          items.push(
            el("span", { className: "p4-focus-hint" }, "Click a cancer type name to focus the whole page on it.")
          );
        }
        focusControlsHost.replaceChildren(...items);
      }

      function renderLegend(breaks) {
        if (!legendHost) return;
        const { el } = ctx.ui;
        const formatNum = scoreFormatter(ctx.ui.formatNum);

        const steps = el("div", { className: "p4-legend-steps", role: "list" },
          ...SIGNED_RAMP.map(([bg, fg], idx) => {
            let cutoff;
            if (idx === 0) cutoff = `below ${formatNum(breaks[0], 2)}`;
            else if (idx === breaks.length) cutoff = `${formatNum(breaks[idx - 1], 2)} or above`;
            else cutoff = `${formatNum(breaks[idx - 1], 2)} to ${formatNum(breaks[idx], 2)}`;
            return el("span", {
              className: "p4-legend-step",
              role: "listitem",
              style: { backgroundColor: bg, color: fg },
              title: `${TIER_NAMES[idx]}: score ${cutoff}`,
            },
            el("strong", null, TIER_SHORT[idx]),
            el("span", { className: "p4-legend-range" }, cutoff));
          })
        );

        legendHost.replaceChildren(
          el("div", { className: "p4-scale" },
            el("span", { className: "p4-scale-end" }, "← Stronger predicted effect"),
            steps,
            el("span", { className: "p4-scale-end" }, "Weaker predicted effect →")
          ),
          el("p", { className: "p4-legend-disclosure" },
            "Each number is a predicted drug score (z-score), averaged across cancer cell lines of that type. It estimates how much the drug affects those cells compared with a typical cancer cell line. Lower (more negative) means a stronger predicted effect; below −1 counts as a predicted hit. The technical measure is log IC50 (ln IC50). Only drugs with a correlation of at least 0.3 when checked on cell lines the model had not seen (Spearman correlation ≥ 0.3) are included. The 25 shown had the lowest predicted scores across cancer types. These scores have not been tested in the lab or in patients."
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
        const targetRow = (selectedDisease && ctx.data.findDiseaseRow(visibleRows, selectedDisease))
          || ctx.data.findDiseaseRow(visibleRows, focusDisease)
          || visibleRows[0];

        const ranked = rankDrugsForRow(targetRow, drugs);
        if (!ranked.length) return null;
        return {
          row: targetRow,
          drug: ranked[0].drug,
          z: ranked[0].z,
        };
      }

      function renderFocusStrip(rows, drugs, selectedDisease, activeCell) {
        if (!focusStripHost) return;
        const { el } = ctx.ui;
        const formatNum = scoreFormatter(ctx.ui.formatNum);
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const focusRow = ctx.data.findDiseaseRow(rows, focusDisease);

        const activeQuickDrug = (typeof document !== "undefined" && focusStripHost.contains(document.activeElement))
          ? document.activeElement?.dataset?.quickDrug || null
          : null;

        if (!focusRow) {
          focusStripHost.replaceChildren(
            el("div", { className: "p4-drug-focus-missing" },
              el("strong", null, `${focusDisease} is not in this prediction set.`),
              ` None of the ${rows.length} cancer types here matches it, so no row is selected. The study has no result for this cancer label; that is not a score of zero. All ${rows.length} types are listed below.`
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
              `Top 3 predicted drugs for ${focusRow.cancerType}`
            ),
            el("span", { className: "p4-drug-focus-caveat" },
              "Lowest scores mean the strongest predicted effects. Select one to see details."
            )
          ),
          el("div", {
            className: "p4-drug-focus-actions",
            role: "group",
            "aria-label": `Top 3 predicted drugs for ${focusRow.cancerType}`,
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
              "aria-label": `${item.drug}, predicted score ${formatNum(item.z, 2)}, rank ${idx + 1} of ${ranked.length} for ${focusRow.cancerType}`,
              onClick: () => {
                const q = searchQuery.trim().toLowerCase();
                if (q && !focusRow.cancerType.toLowerCase().includes(q)) {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                }
                selectedCell = { cancerType: focusRow.cancerType, drug: item.drug };
                renderContent();
              },
            },
            el("span", { className: "p4-drug-quick-rank", "aria-hidden": "true" }, `#${idx + 1}`),
            `${item.drug} (${formatNum(item.z, 2)})`);
          }),
          worst ? el("span", { className: "p4-drug-focus-contrast" },
            `Weakest predicted effect: ${worst.drug} (${formatNum(worst.z, 2)})`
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
        const { el } = ctx.ui;
        const formatNum = scoreFormatter(ctx.ui.formatNum);

        if (!activeCell) {
          inspectorHost.replaceChildren(
            el("div", { className: "p4-inspector-empty" },
              el("h3", { className: "p4-inspector-title" }, "Drug estimate details"),
              el("p", null, "Select a square in the chart to see its estimated drug score, how it compares with a typical cancer cell line, and its rank among drugs for this cancer type.")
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
        const compare = step.index <= 1
          ? "more sensitive than a typical cell line"
          : (step.index === 2 ? "about as sensitive as a typical cell line" : "less sensitive than a typical cell line");
        const takeaway = `${row.cancerType} cell lines are predicted to be ${compare} to ${drug}. It ranks #${rankNum} of ${ranked.length} drugs for this cancer type (#1 = strongest predicted effect).`;

        inspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, "Selected prediction"),
              el("h3", { className: "p4-inspector-title" }, drug),
              el("div", { className: "p4-inspector-meta" }, `in ${row.cancerType}`)
            ),
            el("div", { className: "p4-inspector-meta" },
              el("span", {
                className: "p4-tier-pill",
                style: { backgroundColor: step.bg, color: step.fg },
              }, step.tier)
            )
          ),
          el("p", { className: "p4-inspector-summary" }, takeaway),
          el("div", { className: "p4-kv-grid p4-kv-list" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Estimated drug score (z-score)"),
              el("strong", null, formatNum(z, 2))
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Score range shown by this colour"),
              el("strong", null, step.rangeLabel)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Rank among drugs for this cancer type"),
              el("strong", null, `#${rankNum} of ${ranked.length}`)
            )
          ),
          el("p", { className: "p4-inspector-note p4-legend-note" },
            "A computer estimate for cancer cells grown in a lab dish (GDSC2 v8.5). It has not been tested in the lab or in patients. It is not medical advice."
          ),
          el("div", { className: "p4-inspector-actions" },
            el("button", {
              type: "button",
              className: `cme-btn ${isCurrentFocus ? "cme-btn-primary" : "cme-btn-secondary"}`,
              "aria-pressed": String(isCurrentFocus),
              onClick: () => ctx.state.set({ selectedDisease: isCurrentFocus ? "" : row.cancerType }),
            }, isCurrentFocus ? `Page focused on ${row.cancerType} ✓` : `Focus page on ${row.cancerType}`)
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
          "aria-label": "Filter cancer types in the drug prediction heatmap",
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
        focusStripHost = el("section", { className: "p4-drug-focus-strip", "aria-label": "Top predicted drugs for the focus cancer" });
        mainViewHost = el("div", { className: "p4-drug-view" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Selected drug prediction details", "aria-live": "polite" });

        return el("div", { className: "p4-drug-matrix-shell" },
          legendHost,
          focusStripHost,
          toolbar,
          el("div", { className: "p4-drug-workspace" }, mainViewHost, inspectorHost)
        );
      }

      function renderMatrixView(rows, drugs, breaks, selectedDisease) {
        const { el } = ctx.ui;
        const formatNum = scoreFormatter(ctx.ui.formatNum);
        const q = searchQuery.trim().toLowerCase();
        const visibleRows = q ? rows.filter((r) => r.cancerType.toLowerCase().includes(q)) : rows;
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const pinRow = ctx.data.findDiseaseRow(visibleRows, focusDisease);
        const orderedRows = pinRow
          ? [pinRow, ...visibleRows.filter((r) => r !== pinRow)]
          : visibleRows;

        const matchCount = selectedDisease
          ? rows.filter((r) => ctx.data.matchDisease(r.cancerType, selectedDisease)).length
          : 0;
        renderFocusControls(selectedDisease, matchCount);

        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = `Showing ${orderedRows.length} of ${rows.length} cancer types · ${drugs.length} drugs`;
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
              el("p", null, `No cancer type in this estimate matches "${searchQuery.trim()}".`),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                  renderContent();
                },
              }, "Clear filter")
            )
          );
          renderInspector(null, drugs, breaks, selectedDisease);
          return;
        }

        const scrollHint = el("div", {
          className: "p4-scroll-hint",
          dataset: { p4ScrollHint: "true" },
          }, `Scroll sideways to see all ${drugs.length} drugs →`);

        let selectedBtn = null;
        const cornerHead = el("th", { scope: "col", className: "p4-sticky-col" }, "Cancer type");
        const thead = el("thead", null,
          el("tr", null,
            cornerHead,
            ...drugs.map((drug) => el("th", { scope: "col", className: "p4-drug-col-head", title: drug },
              el("span", { className: "p4-drug-col-label" }, drug)))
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
                  title: isMatch ? `Page is focused on ${row.cancerType}` : `Focus the whole page on ${row.cancerType}`,
                  onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
                },
                el("span", { className: "p4-row-label" }, row.cancerType),
                isPinned ? el("span", { className: "p4-row-pill" }, isMatch ? "Focus" : "Default focus") : null)
              ),
              ...drugs.map((drug) => {
                const z = row.scores[drug];
                const step = getSignedStep(z, breaks, formatNum);
                const isCellSelected = Boolean(activeCell && activeCell.row.cancerType === row.cancerType && activeCell.drug === drug);
                const cellBtn = el("button", {
                    type: "button",
                    className: `p4-cell-btn${isCellSelected ? " is-selected is-selected-cell" : ""}`,
                    style: { backgroundColor: step.bg, color: step.fg },
                    dataset: {
                      cancer: row.cancerType,
                      drug,
                      z: String(z),
                    },
                    "aria-label": `${row.cancerType}, ${drug}: estimated drug score ${formatNum(z, 2)}, ${step.tier}`,
                    title: `${drug} in ${row.cancerType}: estimated score ${formatNum(z, 2)} · ${step.tier}`,
                    "aria-pressed": String(isCellSelected),
                    onClick: () => {
                      selectedCell = { cancerType: row.cancerType, drug };
                      renderContent();
                    },
                  }, formatNum(z, 2));
                if (isCellSelected) selectedBtn = cellBtn;
                return el("td", { className: `p4-heat-cell${isCellSelected ? " is-cell-selected" : ""}` }, cellBtn);
              })
            );
          })
        );

        const heatScroll = el("div", {
          className: "p4-heat-scroll",
          tabindex: "0",
          "aria-label": "Drug prediction heatmap. Scroll sideways to see all drugs.",
        }, el("table", { className: "p4-drug-table" }, thead, tbody));

        // Re-rendering must not throw away the reader's scroll position, and the selected cell should stay in view.
        const prevScroll = mainViewHost.querySelector(".p4-heat-scroll");
        const prevLeft = prevScroll?.scrollLeft || 0;
        const prevTop = prevScroll?.scrollTop || 0;
        mainViewHost.replaceChildren(scrollHint, heatScroll);
        heatScroll.scrollLeft = prevLeft;
        heatScroll.scrollTop = prevTop;
        const revealSelected = () => {
          if (!selectedBtn || typeof selectedBtn.getBoundingClientRect !== "function" || typeof heatScroll.getBoundingClientRect !== "function") return true;
          const box = heatScroll.getBoundingClientRect();
          const cell = selectedBtn.getBoundingClientRect();
          const corner = cornerHead.getBoundingClientRect();
          if (!(box.width > 0 && cell.width > 0)) return false;
          if (cell.left < box.left + corner.width) heatScroll.scrollLeft -= (box.left + corner.width - cell.left) + 8;
          else if (cell.right > box.right) heatScroll.scrollLeft += (cell.right - box.right) + 8;
          if (cell.top < box.top + corner.height) heatScroll.scrollTop -= (box.top + corner.height - cell.top) + 8;
          else if (cell.bottom > box.bottom) heatScroll.scrollTop += (cell.bottom - box.bottom) + 8;
          return true;
        };
        // On first mount the module is not attached yet, so measure on the next frame instead.
        if (!revealSelected() && typeof requestAnimationFrame === "function") requestAnimationFrame(revealSelected);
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

      function renderContent() {
        const scr = ctx.data?.screening || { drugs: [], rows: [] };
        const st = ctx.state?.get?.() || {};
        const selectedDisease = st.selectedDisease || "";
        renderLegend(TIGHT_BREAKS);
        renderMatrixView(scr.rows, scr.drugs, TIGHT_BREAKS, selectedDisease);
      }

      rootEl = ctx.ui.el("div", { className: "p4-module p4-drug-module" });
      container.replaceChildren(rootEl);
      rootEl.replaceChildren(buildHeader(), buildMatrixShell());
      renderContent();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          if (!ctx.changed?.includes("selectedDisease")) return;
          const nextDisease = ctx.state?.get?.().selectedDisease || "";
          if (nextDisease !== lastGlobalDisease) {
            lastGlobalDisease = nextDisease;
            selectedCell = null;
          }
          renderContent();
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
  });
})();
