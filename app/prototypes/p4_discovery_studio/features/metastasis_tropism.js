(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before registering p4-metastasis-tropism.");
  }

  const ORGANS = [
    { key: "brain", label: "Brain" },
    { key: "lung", label: "Lung" },
    { key: "liver", label: "Liver" },
    { key: "bone", label: "Bone" },
    { key: "kidney", label: "Kidney" },
    { key: "all5", label: "All 5" },
  ];

  const INDIVIDUAL_ORGANS = ORGANS.slice(0, 5);

  const PURPLE_BREAKS = [-3.5, -3.0, -2.5, -2.0];
  const PURPLE_RAMP = [
    ["#f1effb", "#24232c"],
    ["#d6cef3", "#24232c"],
    ["#b3a4e8", "#24232c"],
    ["#6a50c4", "#ffffff"],
    ["#3f2590", "#ffffff"],
  ];

  function getPurpleStep(value, formatNum) {
    const idx = PURPLE_BREAKS.filter((b) => value >= b).length;
    const [bg, fg] = PURPLE_RAMP[idx];
    let label = "";
    if (idx === 0) {
      label = `Below ${formatNum(PURPLE_BREAKS[0], 2)}`;
    } else if (idx === PURPLE_BREAKS.length) {
      label = `${formatNum(PURPLE_BREAKS[idx - 1], 2)} or above`;
    } else {
      label = `${formatNum(PURPLE_BREAKS[idx - 1], 2)} to ${formatNum(PURPLE_BREAKS[idx], 2)}`;
    }
    return { index: idx, bg, fg, label };
  }

  function buildLegend(ui) {
    const { el, formatNum } = ui;
    const steps = el("div", { className: "p4-legend-steps" },
      ...PURPLE_RAMP.map(([bg, fg], idx) => {
        let label;
        if (idx === 0) label = `< ${formatNum(PURPLE_BREAKS[0], 2)}`;
        else if (idx === PURPLE_BREAKS.length) label = `≥ ${formatNum(PURPLE_BREAKS[idx - 1], 2)}`;
        else label = `${formatNum(PURPLE_BREAKS[idx - 1], 2)} to ${formatNum(PURPLE_BREAKS[idx], 2)}`;
        return el("span", {
          className: "p4-legend-step",
          style: { backgroundColor: bg, color: fg },
        }, label);
      })
    );
    return el("div", { className: "p4-legend", dataset: { p4MetLegend: "true" } },
      el("p", { className: "p4-legend-disclosure" }, "Mean log₁₀ metastatic potential (higher = greater metastatic tropism):"),
      steps
    );
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(String(val));
    }
    return String(val).replace(/["\\]/g, "\\$&");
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

  function sortRows(rows, sortKey) {
    const copy = rows.slice();
    if (sortKey === "cancerType") {
      copy.sort((a, b) => a.cancerType.localeCompare(b.cancerType));
    } else if (sortKey === "nLines") {
      copy.sort((a, b) => (b.nLines - a.nLines) || (b.potentials.all5 - a.potentials.all5) || a.cancerType.localeCompare(b.cancerType));
    } else {
      const key = ORGANS.some((o) => o.key === sortKey) ? sortKey : "all5";
      copy.sort((a, b) => (b.potentials[key] - a.potentials[key]) || a.cancerType.localeCompare(b.cancerType));
    }
    return copy;
  }

  CME.registerFeature({
    id: "p4-metastasis-tropism",
    prototype: "p4_discovery_studio",
    title: "MetMap 500 Organ Tropism",
    slot: "summary",
    category: "Metastasis",
    variants: [
      { id: "organ-matrix", label: "Organ Potential Matrix" },
      { id: "cancer-profile", label: "Focus Disease Organ Profile" },
    ],
    defaultVariant: "organ-matrix",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let searchQuery = "";
      let sortKey = "all5";
      let showPctMet = true;

      let searchInputEl = null;
      let sortSelectEl = null;
      let pctCheckboxEl = null;
      let focusSelectEl = null;
      let headerFocusHost = null;
      let toolbarMetaHost = null;
      let bodyHost = null;
      let rootEl = null;
      let renderedVariant = null;

      function buildHeader() {
        const { el, badge } = ctx.ui;
        headerFocusHost = el("div", { className: "p4-focus-bar" });
        return el("header", { className: "p4-module-head" },
          el("div", { className: "p4-module-head-top" },
            el("div", { className: "p4-module-title-row" },
              badge("Measured in mice · MetMap 500", "verified"),
              el("h2", { className: "p4-module-title" }, "MetMap 500 Organ Tropism")
            ),
            headerFocusHost
          ),
          el("p", { className: "p4-module-sub" },
            "Mean log₁₀ metastatic potential measured in mice across 5 organs (brain, lung, liver, bone, kidney) and combined all5, with percentage of cell lines above −2 (%met) and cell line count n_lines (≥ 5 cell lines per group)."
          )
        );
      }

      function renderFocusControls(selectedDisease, matchCount) {
        if (!headerFocusHost) return;
        const { el, badge } = ctx.ui;
        const nodes = [];
        if (selectedDisease) {
          nodes.push(
            badge(`Disease focus: ${selectedDisease}${typeof matchCount === "number" ? ` (${matchCount} match${matchCount === 1 ? "" : "es"})` : ""}`, "info"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Clear disease focus")
          );
        } else {
          nodes.push(
            el("span", { className: "p4-focus-hint" }, "Click a cancer type to sync global disease focus.")
          );
        }
        headerFocusHost.replaceChildren(...nodes);
      }

      function buildMatrixShell() {
        const { el } = ctx.ui;
        const searchId = ctx.uid("met-search");
        const sortId = ctx.uid("met-sort");
        const pctId = ctx.uid("met-pct");

        searchInputEl = el("input", {
          id: searchId,
          type: "search",
          className: "p4-search-input",
          value: searchQuery,
          placeholder: "Filter cancer types…",
          "aria-label": "Filter MetMap 500 cancer types",
          onInput: (ev) => {
            searchQuery = ev.target.value;
            renderDynamicBody();
          },
        });

        sortSelectEl = el("select", {
          id: sortId,
          className: "p4-sort-select",
          "aria-label": "Sort MetMap 500 cancer types",
          onChange: (ev) => {
            sortKey = ev.target.value;
            renderDynamicBody();
          },
        },
        el("option", { value: "all5", selected: sortKey === "all5" }, "All 5 combined (highest)"),
        el("option", { value: "brain", selected: sortKey === "brain" }, "Brain potential (highest)"),
        el("option", { value: "lung", selected: sortKey === "lung" }, "Lung potential (highest)"),
        el("option", { value: "liver", selected: sortKey === "liver" }, "Liver potential (highest)"),
        el("option", { value: "bone", selected: sortKey === "bone" }, "Bone potential (highest)"),
        el("option", { value: "kidney", selected: sortKey === "kidney" }, "Kidney potential (highest)"),
        el("option", { value: "nLines", selected: sortKey === "nLines" }, "Cell lines n_lines (highest)"),
        el("option", { value: "cancerType", selected: sortKey === "cancerType" }, "Cancer type (A–Z)"));

        pctCheckboxEl = el("input", {
          id: pctId,
          type: "checkbox",
          checked: showPctMet,
          "aria-label": "Show percentage of cell lines above minus 2 inline",
          onChange: (ev) => {
            showPctMet = Boolean(ev.target.checked);
            renderDynamicBody();
          },
        });

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Filter"),
            searchInputEl
          ),
          el("div", { className: "p4-control" },
            el("label", { htmlFor: sortId }, "Sort"),
            sortSelectEl
          ),
          el("label", { className: "p4-control p4-toggle-label", htmlFor: pctId },
            pctCheckboxEl,
            "Show %met (> −2) inline"
          ),
          toolbarMetaHost
        );

        bodyHost = el("div", { className: "p4-met-body" });
        return el("div", { className: "p4-met-matrix-shell" }, toolbar, buildLegend(ctx.ui), bodyHost);
      }

      function buildProfileShell() {
        const { el } = ctx.ui;
        const selectId = ctx.uid("met-focus-select");
        const rows = ctx.data?.metastasis?.rows || [];

        focusSelectEl = el("select", {
          id: selectId,
          className: "p4-focus-select",
          "aria-label": "Select MetMap 500 cancer type to inspect",
          onChange: (ev) => {
            ctx.state.set({ selectedDisease: ev.target.value });
          },
        },
        el("option", { value: "" }, "— Choose a MetMap 500 group —"),
        ...rows.map((r) =>
          el("option", { value: r.cancerType }, `${r.cancerType} (n=${r.nLines})`)
        ));

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: selectId }, "Inspect MetMap group"),
            focusSelectEl
          ),
          toolbarMetaHost
        );

        bodyHost = el("div", { className: "p4-met-body" });
        return el("div", { className: "p4-met-profile-shell" }, toolbar, buildLegend(ctx.ui), bodyHost);
      }

      function renderMatrixBody(rows, selectedDisease) {
        const { el, formatNum } = ctx.ui;
        const q = searchQuery.trim().toLowerCase();
        const filtered = q ? rows.filter((r) => r.cancerType.toLowerCase().includes(q)) : rows;
        const sorted = sortRows(filtered, sortKey);

        const matchCount = selectedDisease
          ? rows.filter((r) => ctx.data.matchDisease(r.cancerType, selectedDisease)).length
          : 0;
        renderFocusControls(selectedDisease, matchCount);

        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = `Showing ${sorted.length} of ${rows.length} groups`;
        }

        if (!sorted.length) {
          bodyHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, `No MetMap 500 cancer types matched "${searchQuery.trim()}".`),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                  renderDynamicBody();
                },
              }, "Reset search")
            )
          );
          return;
        }

        const activeBtnCancer = (typeof document !== "undefined" && container.contains(document.activeElement))
          ? document.activeElement?.dataset?.cancerType || null
          : null;

        const thead = el("thead", null,
          el("tr", null,
            el("th", { scope: "col", className: "p4-sticky-col" }, "Cancer Type"),
            ...ORGANS.map((o) => el("th", { scope: "col" }, o.label)),
            el("th", { scope: "col" }, "Cell lines (n_lines)")
          )
        );

        const tbody = el("tbody", null,
          ...sorted.map((row) => {
            const isMatch = Boolean(selectedDisease && ctx.data.matchDisease(row.cancerType, selectedDisease));
            return el("tr", { className: isMatch ? "is-disease-match is-selected-row" : "" },
              el("th", { scope: "row", className: "p4-sticky-col" },
                el("button", {
                  type: "button",
                  className: "p4-row-btn",
                  "aria-pressed": String(isMatch),
                  dataset: { cancerType: row.cancerType },
                  onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
                }, row.cancerType)
              ),
              ...ORGANS.map((o) => {
                const val = row.potentials[o.key];
                const pct = row.pctMet[o.key];
                const step = getPurpleStep(val, formatNum);
                return el("td", {
                  className: "p4-heat-cell",
                  style: { backgroundColor: step.bg, color: step.fg },
                  title: `${row.cancerType} · ${o.label}: ${formatNum(val, 2)} log₁₀ (${pct}% > −2)`,
                },
                el("span", { className: "p4-heat-val" }, formatNum(val, 2)),
                showPctMet ? el("span", { className: "p4-heat-pct" }, `${pct}% > −2`) : null);
              }),
              el("td", { className: "p4-nlines-cell" }, String(row.nLines))
            );
          })
        );

        const tableScroll = el("div", {
          className: "p4-table-scroll",
          tabindex: "0",
          "aria-label": "MetMap 500 organ metastatic potential matrix",
        }, el("table", { className: "p4-met-table" }, thead, tbody));

        bodyHost.replaceChildren(tableScroll);

        if (activeBtnCancer) {
          const btn = bodyHost.querySelector(`button.p4-row-btn[data-cancer-type="${escapeAttr(activeBtnCancer)}"]`);
          if (btn && typeof btn.focus === "function") btn.focus({ preventScroll: true });
        }
      }

      function renderProfileBody(rows, selectedDisease) {
        const { el, badge, formatNum } = ctx.ui;
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        const matchedRow = findFocusRow(rows, ctx.data, focusDisease);

        renderFocusControls(selectedDisease, matchedRow ? 1 : 0);

        if (focusSelectEl) {
          focusSelectEl.value = matchedRow ? matchedRow.cancerType : "";
        }
        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = matchedRow
            ? `Showing ${matchedRow.cancerType} (n=${matchedRow.nLines})`
            : `No exact MetMap match for "${focusDisease}"`;
        }

        if (!matchedRow) {
          const sampleRows = rows.slice(0, 3);
          bodyHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("h3", null, `No MetMap 500 row matched "${focusDisease}"`),
              el("p", null, "MetMap 500 covers 26 solid-tumor groups with at least 5 cell lines per group. Choose a listed MetMap 500 cancer type from the switcher above or inspect a representative group below:"),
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
          return;
        }

        let strongestOrgan = INDIVIDUAL_ORGANS[0];
        for (const o of INDIVIDUAL_ORGANS) {
          if (matchedRow.potentials[o.key] > matchedRow.potentials[strongestOrgan.key]) {
            strongestOrgan = o;
          }
        }
        const strongestVal = matchedRow.potentials[strongestOrgan.key];
        const strongestPct = matchedRow.pctMet[strongestOrgan.key];
        const all5Val = matchedRow.potentials.all5;
        const all5Pct = matchedRow.pctMet.all5;

        const barRows = ORGANS.map((o) => {
          const val = matchedRow.potentials[o.key];
          const pct = matchedRow.pctMet[o.key];
          const step = getPurpleStep(val, formatNum);
          const pctWidth = Math.max(0, Math.min(100, ((val - (-4.0)) / 4.0) * 100));
          return el("div", { className: `p4-organ-bar-row${o.key === "all5" ? " is-all5" : ""}` },
            el("div", { className: "p4-organ-bar-label" },
              el("strong", null, o.key === "all5" ? "All 5 (combined)" : o.label),
              el("span", { className: "p4-organ-bar-pct" }, `${pct}% > −2`)
            ),
            el("div", {
              className: "p4-organ-track",
              role: "img",
              "aria-label": `${o.label}: mean log10 potential ${formatNum(val, 2)}, ${pct}% above minus 2`,
            },
            el("span", {
              className: "p4-organ-fill",
              style: {
                display: "block",
                width: `${pctWidth.toFixed(1)}%`,
                backgroundColor: step.bg,
                border: "1px solid rgba(36, 35, 44, 0.25)",
              },
            })),
            el("div", { className: "p4-organ-bar-val" },
              el("span", {
                className: "p4-organ-val-pill",
                style: { backgroundColor: step.bg, color: step.fg },
              }, formatNum(val, 2))
            )
          );
        });

        const profileCard = el("section", {
          className: "p4-profile-card",
          "aria-label": `Organ profile for ${matchedRow.cancerType}`,
        },
        el("div", { className: "p4-profile-head" },
          el("div", null,
            el("p", { className: "p4-profile-kicker" }, selectedDisease ? "Active disease focus" : "Default focus disease (Ewing Sarcoma)"),
            el("h3", { className: "p4-profile-title" }, matchedRow.cancerType)
          ),
          el("div", { className: "p4-profile-badges" },
            badge(`n_lines = ${matchedRow.nLines} (≥ 5)`, "verified"),
            badge(`Strongest organ: ${strongestOrgan.label} (${formatNum(strongestVal, 2)})`, "info")
          )
        ),
        el("div", { className: "p4-kv-grid p4-profile-summary" },
          el("div", { className: "p4-kv-item" },
            el("span", null, "Strongest single-organ tropism"),
            el("strong", null, `${strongestOrgan.label} · ${formatNum(strongestVal, 2)}`),
            el("small", null, `${strongestPct}% of lines > −2`)
          ),
          el("div", { className: "p4-kv-item" },
            el("span", null, "Combined all5 measure"),
            el("strong", null, formatNum(all5Val, 2)),
            el("small", null, `${all5Pct}% of lines > −2`)
          ),
          el("div", { className: "p4-kv-item" },
            el("span", null, "Measured cohort size"),
            el("strong", null, `${matchedRow.nLines} cell lines`),
            el("small", null, "Meets ≥ 5 cell line minimum")
          )
        ),
        el("div", { className: "p4-organ-bars" },
          el("div", { className: "p4-organ-axis" },
            el("span", null, "−4.00 (low)"),
            el("span", null, "−2.00 (%met threshold)"),
            el("span", null, "0.00 (high)")
          ),
          ...barRows
        ));

        bodyHost.replaceChildren(profileCard);
      }

      function renderDynamicBody() {
        const rows = ctx.data?.metastasis?.rows || [];
        const selectedDisease = ctx.state?.get?.().selectedDisease || "";
        if (renderedVariant === "cancer-profile") {
          renderProfileBody(rows, selectedDisease);
        } else {
          renderMatrixBody(rows, selectedDisease);
        }
      }

      function buildForVariant(variant) {
        renderedVariant = variant === "cancer-profile" ? "cancer-profile" : "organ-matrix";
        const shell = renderedVariant === "cancer-profile" ? buildProfileShell() : buildMatrixShell();
        rootEl.replaceChildren(buildHeader(), shell);
        renderDynamicBody();
      }

      rootEl = ctx.ui.el("div", { className: "p4-module p4-met-module" });
      container.replaceChildren(rootEl);
      buildForVariant(ctx.variant);

      return {
        update(nextCtx) {
          ctx = nextCtx;
          const nextVariant = ctx.variant === "cancer-profile" ? "cancer-profile" : "organ-matrix";
          if (nextVariant !== renderedVariant) {
            buildForVariant(nextVariant);
          } else {
            renderDynamicBody();
          }
        },
        unmount() {
          searchInputEl = null;
          sortSelectEl = null;
          pctCheckboxEl = null;
          focusSelectEl = null;
          headerFocusHost = null;
          toolbarMetaHost = null;
          bodyHost = null;
          rootEl = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const met = ctx?.data?.metastasis;
      if (!met || !Array.isArray(met.rows) || met.rows.length !== 26) {
        return { ok: false, reason: `Expected 26 MetMap 500 rows, found ${met?.rows?.length ?? 0}.` };
      }
      const organKeys = ["brain", "lung", "liver", "bone", "kidney", "all5"];
      for (const row of met.rows) {
        if (!Number.isFinite(row.nLines) || row.nLines < 5) {
          return { ok: false, reason: `Invalid nLines (${row.nLines}) for '${row.cancerType}' (expected >= 5).` };
        }
        for (const k of organKeys) {
          if (!Number.isFinite(row.potentials?.[k]) || !Number.isFinite(row.pctMet?.[k])) {
            return { ok: false, reason: `Non-finite MetMap value for '${row.cancerType}' (${k}).` };
          }
        }
      }

      if (ctx.host) {
        const mod = ctx.host.querySelector(".p4-met-module");
        if (!mod || !mod.textContent.trim()) {
          return { ok: false, reason: "Missing or empty .p4-met-module DOM." };
        }
        const steps = mod.querySelectorAll(".p4-legend .p4-legend-step");
        if (steps.length !== 5) {
          return { ok: false, reason: `Expected 5 purple legend steps, found ${steps.length}.` };
        }
        if (ctx.variant === "cancer-profile") {
          const hasProfile = Boolean(mod.querySelector(".p4-profile-card .p4-organ-bars"));
          const hasEmpty = Boolean(mod.querySelector(".p4-empty-notice"));
          if (!hasProfile && !hasEmpty) {
            return { ok: false, reason: "cancer-profile variant missing .p4-profile-card (.p4-organ-bars) or .p4-empty-notice." };
          }
        } else {
          const trCount = mod.querySelectorAll(".p4-met-table tbody tr").length;
          if (trCount !== 26) {
            return { ok: false, reason: `Expected 26 rows in .p4-met-table, rendered ${trCount}.` };
          }
        }
      }

      return { ok: true };
    },
  });
})();
