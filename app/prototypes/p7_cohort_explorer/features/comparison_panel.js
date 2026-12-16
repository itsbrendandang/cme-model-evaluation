(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must initialize before p7-comparison.");
  }

  const STATUS_TEXT = {
    available: "Recorded",
    negative: "Checked, not found",
    missing: "No data",
  };

  CME.registerFeature({
    id: "p7-comparison",
    prototype: "p7_cohort_explorer",
    title: "Side-by-side cell line comparison",
    slot: "secondary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      const selectId = ctx.uid("cmp-add");
      const selectEl = ctx.ui.el("select", {
        id: selectId,
        "aria-label": "Choose a cell line to add to comparison",
      });
      const hostEl = ctx.ui.el("div", { className: "p7-cmp-host" });
      let populated = false;

      function ensureOptions() {
        if (populated || !ctx.data) return;
        const models = [];
        const seen = new Set();
        for (const m of (ctx.data.audit?.models || [])) {
          seen.add(m.id);
          models.push({ id: m.id, label: `${m.name} (${m.id}) · ${m.disease} · PedDep 2021` });
        }
        for (const m of (ctx.data.embedding?.models || []).slice(0, 120)) {
          if (seen.has(m.id)) continue;
          models.push({ id: m.id, label: `${m.cellLine} (${m.id}) · ${m.disease}` });
        }
        models.sort((a, b) => a.label.localeCompare(b.label));
        selectEl.replaceChildren(
          ctx.ui.el("option", { value: "" }, "Select a cell line to add…"),
          ...models.map((m) => ctx.ui.el("option", { value: m.id }, m.label))
        );
        populated = true;
      }

      function render() {
        ensureOptions();
        const { el, badge, escapeCsvCell, downloadText } = ctx.ui;
        const st = ctx.state.get();
        const shortlist = Array.isArray(st.shortlist) ? st.shortlist : [];
        const records = shortlist.map((id) => CME.data.modelFacts(ctx.data, id)).filter(Boolean);
        const ev = CME.data.EVIDENCE;

        if (!records.length) {
          hostEl.replaceChildren(
            el("div", { className: "cme-empty" },
              el("strong", null, "No cell lines in your comparison list"),
              el("p", null, "Add a cell line above, or shortlist cell lines from Cell Lines or Gene Dependencies."),
              el("div", { className: "p7-empty-actions" },
                el("button", {
                  type: "button",
                  className: "cme-btn cme-btn-secondary",
                  onClick: () => ctx.state.set({ shortlist: ["ACH-000424", "ACH-000039"], selectedModelId: "ACH-000424" }),
                }, "Compare TC-71 and SK-N-MC (Ewing Sarcoma example)")
              )
            )
          );
          return;
        }

        const keys = records[0].measurements.map((m) => ({ key: m.key, label: m.label }));

        hostEl.replaceChildren(
          el("div", { className: "p7-summary-bar" },
            el("p", { className: "p7-cmp-summary" },
              `Comparing ${records.length} shortlisted cell line${records.length === 1 ? "" : "s"} across ${keys.length} record types. Negative findings (“Checked, not found”) are separated from missing records (“No data”).`),
            el("div", { className: "p7-cmp-actions" },
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  const header = ["Record type", ...records.map((r) => `${r.name} (${r.id})`)];
                  const metaRows = [
                    ["Cancer type", ...records.map((r) => r.disease || "Not recorded")],
                    ["Tissue lineage", ...records.map((r) => r.lineage || "Not recorded")],
                    ["Data completeness", ...records.map((r) => `${r.available} of ${r.total}`)],
                  ];
                  const dataRows = keys.map((k) => [
                    k.label,
                    ...records.map((r) => {
                      const item = r.measurements.find((x) => x.key === k.key);
                      return item ? `${STATUS_TEXT[item.status]} — ${item.value}` : "No data";
                    }),
                  ]);
                  const csv = [header, ...metaRows, ...dataRows]
                    .map((row) => row.map((c) => escapeCsvCell(c)).join(","))
                    .join("\n");
                  downloadText("cell_line_comparison.csv", csv, "text/csv");
                },
              }, "Export CSV"),
              shortlist.length > 1 ? el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => ctx.state.set({ shortlist: [records[0].id] }),
              }, "Keep first only") : null
            )
          ),
          el("div", { className: "cme-table-wrap", tabindex: "0", role: "region", "aria-label": "Cell line comparison table" },
            el("table", { className: "cme-table p7-cmp-table" },
              el("caption", null, "Record-by-record comparison of shortlisted cell lines."),
              el("thead", null, el("tr", null,
                el("th", { scope: "col" }, "Record / measurement"),
                ...records.map((r) => el("th", { scope: "col", className: "p7-cmp-col-head" },
                  el("div", { className: "p7-cmp-head-cell" },
                    el("button", {
                      type: "button",
                      className: "p7-disease-btn",
                      "aria-pressed": String(st.selectedModelId === r.id),
                      title: `Inspect ${r.name} in side panel`,
                      onClick: () => ctx.state.set({ selectedModelId: r.id, inspectorOpen: true }),
                    }, r.name),
                    el("span", { className: "cme-mono p7-id-tag" }, r.id),
                    el("button", {
                      type: "button",
                      className: "p7-remove-btn",
                      "aria-label": `Remove ${r.name} from comparison`,
                      title: "Remove from shortlist",
                      onClick: () => ctx.state.toggleShortlist(r.id),
                    }, "Remove")
                  )
                ))
              )),
              el("tbody", null,
                el("tr", null,
                  el("th", { scope: "row" }, "Cancer type & tissue"),
                  ...records.map((r) => el("td", null, [r.disease, r.lineage].filter(Boolean).join(" · ") || "Not recorded"))
                ),
                el("tr", null,
                  el("th", { scope: "row" }, "Completeness"),
                  ...records.map((r) => el("td", { className: "cme-cell-num" }, `${r.available} of ${r.total} recorded`))
                ),
                ...keys.map((k) => el("tr", null,
                  el("th", { scope: "row" }, k.label),
                  ...records.map((r) => {
                    const item = r.measurements.find((x) => x.key === k.key);
                    if (!item || item.status === "missing") {
                      return el("td", { className: "cme-cell-missing p7-cmp-cell" },
                        el("span", { className: "cme-status", dataset: { status: "missing" } }, "No data"),
                        item ? el("span", { className: "p7-cmp-detail" }, item.value) : null
                      );
                    }
                    return el("td", { className: "p7-cmp-cell" },
                      el("div", { className: "p7-cmp-tags" },
                        el("span", { className: "cme-status", dataset: { status: item.status } }, STATUS_TEXT[item.status]),
                        el("span", { className: "cme-ev-tag", dataset: { ev: item.category } }, ev[item.category].short)
                      ),
                      el("span", { className: "p7-cmp-detail" }, item.value),
                      item.status === "available" && item.category === "predicted"
                        ? badge("Estimate only", "predicted")
                        : null
                    );
                  })
                ))
              )
            )
          )
        );
      }

      const addBtn = ctx.ui.el("button", {
        type: "button",
        className: "cme-btn cme-btn-primary",
        onClick: () => {
          const val = selectEl.value;
          if (!val) return;
          const cur = ctx.state.get().shortlist || [];
          if (!cur.includes(val)) ctx.state.set({ shortlist: [...cur, val], selectedModelId: val });
          else ctx.state.set({ selectedModelId: val });
          selectEl.value = "";
        },
      }, "Add to comparison");

      container.replaceChildren(
        ctx.ui.el("section", { className: "p7-module", "aria-label": "Cell line comparison" },
          ctx.ui.el("div", { className: "p7-toolbar" },
            ctx.ui.el("label", { className: "p7-field", htmlFor: selectId }, "Add cell line", selectEl),
            addBtn
          ),
          hostEl
        )
      );
      render();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          if (nextCtx.changed?.some((k) => k === "shortlist" || k === "selectedModelId")) render();
        },
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
