(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must initialize before p7-cancer-types.");
  }

  function buildCoverageRows(data) {
    const pedModels = data.audit?.models || [];
    const embModels = data.embedding?.models || [];
    const metRows = data.metastasis?.rows || [];
    const scrRows = data.screening?.rows || [];
    const drugs = data.screening?.drugs || [];

    return (data.allDiseases || []).map((cancerType) => {
      const pedHits = pedModels.filter((m) => data.matchDisease(m.disease, cancerType));
      const embHits = embModels.filter((m) => data.matchDisease(m.disease, cancerType));
      const metRow = data.findDiseaseRow(metRows, cancerType);
      const scrRow = data.findDiseaseRow(scrRows, cancerType);
      const hits = scrRow ? CME.data.predictedHits(scrRow, drugs) : [];
      const rankedDrugs = scrRow
        ? drugs.map((d) => ({ drug: d, score: scrRow.scores[d] }))
            .filter((x) => Number.isFinite(x.score))
            .sort((a, b) => a.score - b.score || a.drug.localeCompare(b.drug))
        : [];
      return {
        cancerType,
        pedCount: pedHits.length,
        embCount: embHits.length,
        metRow,
        scrRow,
        hitCount: hits.length,
        topDrug: rankedDrugs[0] || null,
        sourceCount: [pedHits.length > 0 || embHits.length > 0, Boolean(metRow), Boolean(scrRow)].filter(Boolean).length,
      };
    });
  }

  CME.registerFeature({
    id: "p7-cancer-types",
    prototype: "p7_cohort_explorer",
    title: "Dataset coverage by cancer type",
    slot: "primary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let query = "";
      let filterMode = "all";
      let sortBy = "sources";

      const searchId = ctx.uid("ct-search");
      const filterId = ctx.uid("ct-filter");
      const sortId = ctx.uid("ct-sort");

      const searchInput = ctx.ui.el("input", {
        id: searchId,
        type: "search",
        className: "p7-input",
        placeholder: "Filter cancer types…",
        "aria-label": "Filter cancer types",
        onInput: (ev) => {
          query = ev.target.value;
          render();
        },
      });
      const filterSelect = ctx.ui.el("select", {
        id: filterId,
        onChange: (ev) => {
          filterMode = ev.target.value;
          render();
        },
      },
      ctx.ui.el("option", { value: "all" }, "All cancer types"),
      ctx.ui.el("option", { value: "all3" }, "Covered in all 3 analysis sets"),
      ctx.ui.el("option", { value: "met" }, "Has MetMap 500 mouse data"),
      ctx.ui.el("option", { value: "scr" }, "Has GDSC2 drug predictions"),
      ctx.ui.el("option", { value: "ped" }, "Has PedDep 2021 cell lines"));

      const sortSelect = ctx.ui.el("select", {
        id: sortId,
        onChange: (ev) => {
          sortBy = ev.target.value;
          render();
        },
      },
      ctx.ui.el("option", { value: "sources" }, "Sort: Most datasets covered"),
      ctx.ui.el("option", { value: "name" }, "Sort: Alphabetical (A–Z)"),
      ctx.ui.el("option", { value: "emb" }, "Sort: DepMap 26Q1 lines"),
      ctx.ui.el("option", { value: "hits" }, "Sort: Predicted drug hits"));

      const summaryHost = ctx.ui.el("div", { className: "p7-summary-bar" });
      const tableHost = ctx.ui.el("div", { className: "p7-table-host" });
      let cachedForData = null;
      let allRows = [];

      function ensureRows() {
        if (cachedForData !== ctx.data) {
          cachedForData = ctx.data;
          allRows = buildCoverageRows(ctx.data);
        }
        return allRows;
      }

      function render() {
        const { el, formatNum, escapeCsvCell, downloadText } = ctx.ui;
        const rows = ensureRows();
        const st = ctx.state.get();
        const focusDisease = (st.selectedDisease || "").trim();
        const q = query.trim().toLowerCase();

        const filtered = rows.filter((r) => {
          if (q && !r.cancerType.toLowerCase().includes(q)) return false;
          if (filterMode === "all3") return r.sourceCount === 3;
          if (filterMode === "met") return Boolean(r.metRow);
          if (filterMode === "scr") return Boolean(r.scrRow);
          if (filterMode === "ped") return r.pedCount > 0;
          return true;
        });

        filtered.sort((a, b) => {
          if (sortBy === "name") return a.cancerType.localeCompare(b.cancerType);
          if (sortBy === "emb") return (b.embCount - a.embCount) || a.cancerType.localeCompare(b.cancerType);
          if (sortBy === "hits") return (b.hitCount - a.hitCount) || a.cancerType.localeCompare(b.cancerType);
          return (b.sourceCount - a.sourceCount) || (b.embCount - a.embCount) || a.cancerType.localeCompare(b.cancerType);
        });

        const all3Count = rows.filter((r) => r.sourceCount === 3).length;
        const metTotal = rows.filter((r) => r.metRow).length;
        const scrTotal = rows.filter((r) => r.scrRow).length;
        const pedTotal = rows.filter((r) => r.pedCount > 0).length;

        summaryHost.replaceChildren(
          el("div", { className: "p7-stat-pills" },
            el("span", { className: "p7-stat-pill" }, el("strong", null, String(rows.length)), " cancer labels"),
            el("span", { className: "p7-stat-pill" }, el("strong", null, String(all3Count)), " in all 3 sets"),
            el("span", { className: "p7-stat-pill" }, el("strong", null, String(pedTotal)), " with PedDep 2021"),
            el("span", { className: "p7-stat-pill" }, el("strong", null, String(metTotal)), " with MetMap 500"),
            el("span", { className: "p7-stat-pill" }, el("strong", null, String(scrTotal)), " with GDSC2 estimates")
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              const cols = [
                "Cancer type", "PedDep 2021 lines", "DepMap 26Q1 lines",
                "MetMap 500 group", "MetMap lines tested", "MetMap all-5 potential", "MetMap % spreading",
                "GDSC2 group", "Predicted hits (< -1)", "Lowest predicted drug",
              ];
              const csv = [cols, ...filtered.map((r) => [
                r.cancerType,
                r.pedCount || "No data",
                r.embCount || "No data",
                r.metRow ? r.metRow.cancerType : "No data",
                r.metRow ? r.metRow.nLines : "",
                r.metRow ? r.metRow.potentials.all5 : "",
                r.metRow ? r.metRow.pctMet.all5 : "",
                r.scrRow ? r.scrRow.cancerType : "No data",
                r.scrRow ? r.hitCount : "No data",
                r.topDrug ? `${r.topDrug.drug} (${r.topDrug.score})` : "",
              ])].map((line) => line.map((c) => escapeCsvCell(c)).join(",")).join("\n");
              downloadText("cancer_type_dataset_coverage.csv", csv, "text/csv");
            },
          }, "Export CSV")
        );

        if (!filtered.length) {
          tableHost.replaceChildren(el("div", { className: "cme-empty" },
            el("strong", null, "No matching cancer type"),
            el("p", null, "Clear the search box or filter to see all cancer types in the bundle.")));
          return;
        }

        const missingCell = (label = "No data") => el("td", { className: "cme-cell-missing" },
          el("span", { className: "cme-status", dataset: { status: "missing" } }, label));

        const navTo = (viewId, disease) => {
          ctx.state.set({ selectedDisease: disease });
          CME.workbench?.navigate?.(viewId, { selectedDisease: disease });
        };

        tableHost.replaceChildren(
          el("div", { className: "cme-table-wrap", tabindex: "0", role: "region", "aria-label": "Cancer type coverage across datasets" },
            el("table", { className: "cme-table p7-coverage-table" },
              el("caption", null, `Showing ${filtered.length} of ${rows.length} cancer labels. “No data” means not covered in that dataset — never a zero score.`),
              el("thead", null, el("tr", null,
                el("th", { scope: "col" }, "Cancer type"),
                el("th", { scope: "col" }, "PedDep 2021 (Cell lines)"),
                el("th", { scope: "col" }, "DepMap 26Q1 (Map)"),
                el("th", { scope: "col" }, "MetMap 500 (Mice)"),
                el("th", { scope: "col" }, "GDSC2 v8.5 (Predicted)"),
                el("th", { scope: "col" }, "Open in view")
              )),
              el("tbody", null, ...filtered.map((r) => {
                const isFocused = Boolean(focusDisease && ctx.data.matchDisease(r.cancerType, focusDisease));
                return el("tr", { className: isFocused ? "p7-row-focused" : undefined },
                  el("th", { scope: "row" },
                    el("button", {
                      type: "button",
                      className: "p7-disease-btn",
                      "aria-pressed": String(isFocused),
                      title: isFocused ? `Focused on ${r.cancerType}` : `Focus workspace on ${r.cancerType}`,
                      onClick: () => ctx.state.set({ selectedDisease: isFocused ? "" : r.cancerType }),
                    }, r.cancerType)
                  ),
                  r.pedCount > 0
                    ? el("td", { className: "cme-cell-num" }, `${r.pedCount} lines`)
                    : missingCell("Not in PedDep"),
                  r.embCount > 0
                    ? el("td", { className: "cme-cell-num" }, `${r.embCount} lines`)
                    : missingCell("Not in 26Q1"),
                  r.metRow
                    ? el("td", null, `${r.metRow.nLines} lines · ${r.metRow.pctMet.all5}% spread (${formatNum(r.metRow.potentials.all5, 2)})`)
                    : missingCell("Not in MetMap"),
                  r.scrRow
                    ? el("td", null, r.topDrug
                      ? `${r.hitCount} hits (< −1) · top ${r.topDrug.drug} (${formatNum(r.topDrug.score, 2)})`
                      : `${r.hitCount} hits`)
                    : missingCell("Not estimated"),
                  el("td", { className: "p7-jump-cell" },
                    r.metRow ? el("button", { type: "button", className: "p7-mini-link", onClick: () => navTo("metastasis", r.cancerType) }, "Metastasis") : null,
                    r.scrRow ? el("button", { type: "button", className: "p7-mini-link", onClick: () => navTo("drug-response", r.cancerType) }, "Drugs") : null,
                    r.pedCount > 0 ? el("button", { type: "button", className: "p7-mini-link", onClick: () => navTo("cell-lines", r.cancerType) }, "Cell lines") : null,
                    el("button", { type: "button", className: "p7-mini-link", onClick: () => navTo("patient-guide", r.cancerType) }, "Guide")
                  )
                );
              }))
            )
          )
        );
      }

      container.replaceChildren(
        ctx.ui.el("section", { className: "p7-module", "aria-label": "Cancer type coverage" },
          summaryHost,
          ctx.ui.el("div", { className: "p7-toolbar" },
            ctx.ui.el("label", { className: "p7-field", htmlFor: searchId }, "Search cancer type", searchInput),
            ctx.ui.el("label", { className: "p7-field", htmlFor: filterId }, "Coverage filter", filterSelect),
            ctx.ui.el("label", { className: "p7-field", htmlFor: sortId }, "Order", sortSelect)
          ),
          tableHost
        )
      );
      render();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          if (nextCtx.changed?.includes("selectedDisease")) render();
        },
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
