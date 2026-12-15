(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p3_trajectory_forecaster/features/culture_outcomes_panel.js.");
  }

  const FEATURE_ID = "p3-culture-outcomes";
  const PROTOTYPE_ID = "p3_trajectory_forecaster";
  const ALL_LINEAGES = "All lineages";
  const ALL_FORMATS = "All formats";
  const FORMAT_ORDER = [ALL_FORMATS, "Adherent", "Organoid", "Spheroid", "Mixed", "Suspension"];
  const LOW_N = 5;

  // Cancer type -> tissue types used by the catalog. First matching rule wins; cancer types that
  // can arise in several tissues (for example rhabdoid tumours) are deliberately left unmatched.
  const DISEASE_LINEAGE_HINTS = [
    { match: /\bewing/, lineages: ["Bone", "Soft Tissue"] },
    { match: /\b(osteosarcoma|chondrosarcoma)\b/, lineages: ["Bone"] },
    { match: /\bneuroblastoma\b/, lineages: ["Neuroblast"] },
    { match: /\b(medulloblastoma|glioblastoma|glioma|ependymoma)\b/, lineages: ["Brain or Spinal Cord"] },
    { match: /\bretinoblastoma\b/, lineages: ["Eye"] },
    { match: /\bgerm cell\b/, lineages: ["Germ Cell", "Ovary"] },
    { match: /\b(rhabdomyosarcoma|liposarcoma|synovial sarcoma|epithelioid sarcoma|pleomorphic sarcoma)\b/, lineages: ["Soft Tissue"] },
    { match: /\bsarcomas?\b/, lineages: ["Soft Tissue", "Bone"] },
    { match: /\b(kidney|renal|wilms)\b/, lineages: ["Kidney"] },
    { match: /\bpancrea/, lineages: ["Pancreas"] },
    { match: /\b(gastric|stomach)\b/, lineages: ["Gastric"] },
    { match: /\besophag/, lineages: ["Esophagus"] },
    { match: /\b(colorectal|colon|rectal)\b/, lineages: ["Colorectal"] },
    { match: /\blung\b/, lineages: ["Lung"] },
    { match: /\bbreast\b/, lineages: ["Breast"] },
    { match: /\b(ovary|ovarian)\b/, lineages: ["Ovary"] },
    { match: /\b(melanoma|skin)\b/, lineages: ["Skin"] },
    { match: /(lymphoma|leukemia)\b/, lineages: ["Lymphocyte"] },
    { match: /\b(head and neck|oral cavity)\b/, lineages: ["Head and Neck"] },
    { match: /\b(uterus|uterine|endometrial)\b/, lineages: ["Uterus"] },
    { match: /\b(adrenal|adrenocortical)\b/, lineages: ["Adrenal Gland"] },
  ];

  const formatRank = (format) => {
    const idx = FORMAT_ORDER.indexOf(format);
    return idx === -1 ? 99 : idx;
  };

  function sortFormatRows(rows) {
    return rows.slice().sort((a, b) =>
      formatRank(a.format) - formatRank(b.format) || String(a.format).localeCompare(String(b.format)));
  }

  function sortAllCatalogRows(rows) {
    return rows.slice().sort((a, b) => {
      if (a.lineage === ALL_LINEAGES && b.lineage !== ALL_LINEAGES) return -1;
      if (b.lineage === ALL_LINEAGES && a.lineage !== ALL_LINEAGES) return 1;
      return String(a.lineage).localeCompare(String(b.lineage))
        || formatRank(a.format) - formatRank(b.format)
        || String(a.format).localeCompare(String(b.format));
    });
  }

  function buildSortedLineages(formats) {
    const raw = Array.isArray(formats?.lineages) ? formats.lineages : [];
    const uniqueOthers = Array.from(new Set(raw.filter((l) => l && l !== ALL_LINEAGES)))
      .sort((a, b) => String(a).localeCompare(String(b)));
    return [ALL_LINEAGES, ...uniqueOthers];
  }

  function suggestLineagesForDisease(disease, availableLineages) {
    const norm = String(disease || "").toLowerCase().trim();
    if (!norm) return [];
    const rule = DISEASE_LINEAGE_HINTS.find((item) => item.match.test(norm));
    if (!rule) return [];
    return rule.lineages.filter((lin) => availableLineages.includes(lin));
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const lineageLabel = (lineage) => (lineage === ALL_LINEAGES ? "All tissue types" : lineage);
  const formatLabel = (format) => (format === ALL_FORMATS ? "All formats combined" : format);

  function totalRowFor(formats, lineage) {
    return (formats.byLineage.get(lineage) || []).find((r) => r.format === ALL_FORMATS) || null;
  }

  function rowNotes(row) {
    const notes = [];
    if (row.known > 0 && row.known < LOW_N) {
      notes.push({
        tone: "warning",
        text: `Small sample: ${plural(row.known, "final outcome", "final outcomes")}`,
        title: `Fewer than ${LOW_N} records have a final outcome, so this rate can change a lot with one more record.`,
      });
    }
    if (row.outcomeFlags > 0) {
      notes.push({
        tone: "warning",
        text: `${plural(row.outcomeFlags, "record", "records")} with conflicting outcome fields`,
        title: "The catalog status and the separate “Pass Expansion?” field disagree for this record. The rate follows the catalog status.",
      });
    }
    return notes;
  }

  function buildCsv(rows, ui) {
    const headers = [
      "Tissue type (lineage)",
      "Culture format",
      "Records",
      "Unique model IDs",
      "Records without a final outcome",
      "Records with a final outcome",
      "Expansion complete",
      "Expansion complete (% of final outcomes)",
      "Conflicting outcome flags",
      "Notes",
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
        r.known,
        r.complete,
        r.known > 0 ? r.completion : "",
        r.outcomeFlags,
        rowNotes(r).map((n) => n.text).join("; "),
        r.snapshot,
      ];
      lines.push(cells.map((c) => ui.escapeCsvCell(c)).join(","));
    }
    return lines.join("\n");
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Culture outcomes by format",
    slot: "summary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let selectedLineage = ALL_LINEAGES;
      let lineageFromFocus = false;
      let statusMessage = "";
      let unmounted = false;

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-culture-panel",
        "aria-label": "Culture outcomes by tissue type and culture format",
      });
      container.replaceChildren(root);

      function readSelection() {
        const { state, data } = currentCtx;
        const snap = state?.get ? state.get() : {};
        const disease = String(snap.selectedDisease || "").trim();
        const modelId = snap.selectedModelId || "";
        const model = data?.audit?.models?.find((m) => m.id === modelId)
          || data?.embedding?.byId?.get?.(modelId)
          || null;
        return { disease, model };
      }

      // The sidebar cancer focus drives the tissue filter; a manual pick is only replaced by a new focus.
      function applyCancerFocus() {
        const formats = currentCtx.data?.formats;
        if (!formats) return;
        const { disease } = readSelection();
        const suggested = suggestLineagesForDisease(disease, buildSortedLineages(formats));
        if (disease && suggested.length) {
          selectedLineage = suggested[0];
          lineageFromFocus = true;
        } else if (lineageFromFocus) {
          selectedLineage = ALL_LINEAGES;
          lineageFromFocus = false;
        }
      }

      function render() {
        if (unmounted) return;
        const { ui, data, uid } = currentCtx;
        const { el, badge } = ui;
        const formats = data?.formats;
        if (!formats || !formats.overall) {
          root.replaceChildren(
            el("p", { className: "p3-empty-note" }, "Culture outcome data could not be loaded.")
          );
          return;
        }

        const activeBefore = root.ownerDocument?.activeElement;
        const focusKey = activeBefore && root.contains(activeBefore) ? activeBefore.getAttribute("data-fk") : null;

        const overall = formats.overall;
        const lineages = buildSortedLineages(formats);
        if (!lineages.includes(selectedLineage)) selectedLineage = ALL_LINEAGES;
        const total = totalRowFor(formats, selectedLineage) || overall;
        const scopeName = lineageLabel(selectedLineage);

        const downloadBtn = el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          dataset: { fk: "download" },
          title: "Every tissue type and culture format, one row each",
          onClick: () => {
            const rows = sortAllCatalogRows(formats.rows);
            const ok = ui.downloadText("cme-culture-outcomes.csv", buildCsv(rows, ui), "text/csv;charset=utf-8");
            statusMessage = ok === false
              ? "This browser could not start the download."
              : `Downloaded ${rows.length} rows (all tissue types and formats).`;
            render();
          },
        }, `Download table (CSV, ${formats.rows.length} rows)`);

        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("h2", { className: "p3-panel-title" }, "Culture outcomes by format"),
            el("p", { className: "p3-panel-subtitle" },
              "How often cultures grown directly from patient tissue reached the catalog status “Expansion Complete”, by tissue type and culture format."
            ),
            el("div", { className: "p3-panel-kicker-row" },
              badge("Verified catalog records", "verified"),
              el("span", { className: "p3-snapshot-tag" }, `Catalog snapshot: ${overall.snapshot}`)
            )
          ),
          el("div", { className: "p3-head-actions" },
            downloadBtn,
            statusMessage ? el("p", { className: "p3-inline-status", role: "status" }, statusMessage) : null
          )
        );

        const lineageSelectId = uid("lineage-select");
        const lineageSelect = el("select", {
          id: lineageSelectId,
          dataset: { fk: "lineage" },
          onChange: (ev) => {
            selectedLineage = ev.target.value || ALL_LINEAGES;
            lineageFromFocus = false;
            statusMessage = "";
            render();
          },
        }, ...lineages.map((lin) => {
          const row = totalRowFor(formats, lin);
          const count = row ? ` (${plural(row.records, "record", "records")})` : "";
          return el("option", { value: lin, selected: lin === selectedLineage }, `${lineageLabel(lin)}${count}`);
        }));
        lineageSelect.value = selectedLineage;

        const controlsBar = el("div", { className: "p3-controls-bar" },
          el("div", { className: "p3-control-group" },
            el("label", { htmlFor: lineageSelectId, className: "p3-control-label" }, "Tissue type"),
            lineageSelect,
            selectedLineage !== ALL_LINEAGES
              ? el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary p3-chip-btn",
                dataset: { fk: "lineage-reset" },
                onClick: () => {
                  selectedLineage = ALL_LINEAGES;
                  lineageFromFocus = false;
                  statusMessage = "";
                  render();
                },
              }, "Show all tissue types")
              : null
          )
        );

        const { disease, model } = readSelection();
        const hintSource = disease
          ? { text: `Cancer focus: ${disease}.`, disease }
          : model?.disease
            ? { text: `Selected model: ${model.name || model.cellLine || model.id} (${model.disease}).`, disease: model.disease }
            : null;
        if (hintSource) {
          const suggested = suggestLineagesForDisease(hintSource.disease, lineages);
          const chips = suggested.map((lin, idx) => {
            const active = selectedLineage === lin;
            return el("button", {
              type: "button",
              className: "p3-chip",
              "aria-pressed": String(active),
              dataset: { fk: `hint-${idx}` },
              onClick: () => {
                selectedLineage = active ? ALL_LINEAGES : lin;
                lineageFromFocus = false;
                statusMessage = "";
                render();
              },
            }, lin);
          });
          controlsBar.appendChild(el("div", { className: "p3-disease-hint" },
            el("span", { className: "p3-hint-text" }, hintSource.text),
            ...(suggested.length
              ? [
                el("span", { className: "p3-hint-muted" }, suggested.length === 1 ? "Related tissue type:" : "Related tissue types:"),
                ...chips,
                el("span", { className: "p3-hint-muted p3-hint-note" },
                  "The catalog groups records by tissue type, so the numbers below cover every cancer type from that tissue."),
              ]
              : [el("span", { className: "p3-hint-muted" },
                "No matching tissue type in this catalog, which groups records by tissue rather than cancer type.")])
          ));
        }

        const hasKnownTotal = total.known > 0;
        const terminated = Math.max(0, total.known - total.complete);
        const kpiStrip = el("div", {
          className: "p3-kpi-strip",
          role: "group",
          "aria-label": `Summary for ${scopeName}`,
        },
        el("div", { className: "p3-kpi-card is-lead" },
          el("span", { className: "p3-kpi-label" }, "Reached “Expansion Complete”"),
          el("strong", { className: "p3-kpi-value p3-num" }, hasKnownTotal ? total.completion : "—"),
          el("span", { className: "p3-kpi-sub p3-num" },
            hasKnownTotal
              ? `${total.complete} of ${total.known} records with a final outcome`
              : "No record has a final outcome yet"
          )
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "Catalog records"),
          el("strong", { className: "p3-kpi-value p3-num" }, String(total.records)),
          el("span", { className: "p3-kpi-sub p3-num" },
            `${plural(total.uniqueModels, "unique model ID", "unique model IDs")} · ${scopeName}`)
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "With a final outcome"),
          el("strong", { className: "p3-kpi-value p3-num" }, String(total.known)),
          el("span", { className: "p3-kpi-sub p3-num" }, `${total.complete} expansion complete · ${terminated} terminated`)
        ),
        el("div", { className: "p3-kpi-card" },
          el("span", { className: "p3-kpi-label" }, "No final outcome yet"),
          el("strong", { className: "p3-kpi-value p3-num" }, String(total.unresolved)),
          el("span", { className: "p3-kpi-sub" }, "Left out of the rate")
        ));

        const lineageRows = sortFormatRows(formats.byLineage.get(selectedLineage) || []);

        const rowNodes = lineageRows.map((row) => {
          const hasKnown = row.known > 0;
          const pct = hasKnown && Number.isFinite(row.completionPct) ? Math.max(0, Math.min(100, row.completionPct)) : 0;
          const lowN = hasKnown && row.known < LOW_N;
          const notes = rowNotes(row);
          const name = formatLabel(row.format);
          return el("li", {
            className: `p3-format-row${row.format === ALL_FORMATS ? " is-overall" : ""}`,
            dataset: { format: row.format },
          },
          el("strong", { className: "p3-format-name" }, name),
          el("div", {
            className: "p3-progress-track",
            role: "img",
            "aria-label": hasKnown
              ? `${name}: ${row.completion} reached Expansion Complete (${row.complete} of ${row.known} records with a final outcome)`
              : `${name}: no record has a final outcome yet`,
          },
          el("div", {
            className: `p3-progress-fill${!hasKnown ? " is-empty" : lowN ? " is-low-n" : ""}`,
            style: { width: `${pct}%` },
          })),
          el("span", { className: "p3-format-rate p3-num" }, hasKnown ? row.completion : "—"),
          el("span", { className: "p3-format-count p3-num" },
            hasKnown ? `${row.complete} of ${row.known}` : "no final outcome yet"),
          el("div", { className: "p3-format-metrics p3-num" },
            el("span", null,
              `${plural(row.records, "record", "records")} · ${plural(row.uniqueModels, "unique model ID", "unique model IDs")} · ${row.unresolved} without a final outcome`),
            ...notes.map((n) => {
              const node = badge(n.text, n.tone);
              node.setAttribute("title", n.title);
              return node;
            })
          ));
        });

        const anyLowN = lineageRows.some((r) => r.known > 0 && r.known < LOW_N);
        const barsSection = el("section", { className: "p3-bars-section", "aria-label": `Outcomes by culture format, ${scopeName}` },
          el("div", { className: "p3-bars-head" },
            el("h3", { className: "p3-subhead" }, `By culture format · ${scopeName}`),
            el("div", { className: "p3-bar-legend" },
              el("span", { className: "p3-legend-item" },
                el("i", { className: "p3-legend-swatch", "aria-hidden": "true" }),
                "Share of records with a final outcome that reached “Expansion Complete”"),
              anyLowN
                ? el("span", { className: "p3-legend-item" },
                  el("i", { className: "p3-legend-swatch is-low-n", "aria-hidden": "true" }),
                  `Fewer than ${LOW_N} final outcomes`)
                : null
            )
          ),
          rowNodes.length
            ? el("ul", { className: "p3-bars-grid" }, ...rowNodes)
            : el("p", { className: "p3-empty-note" }, "No culture format rows are recorded for this tissue type.")
        );

        const caveat = el("div", { className: "p3-caveat-note" },
          el("strong", null, "How to read these numbers"),
          el("ul", null,
            el("li", null,
              "The rate counts records marked “Expansion Complete” out of records with a final outcome (“Expansion Complete” or “Terminated”). Records without a final outcome are left out."),
            el("li", null,
              "The catalog cannot estimate the chance of success when starting from fresh tissue."),
            el("li", null,
              "Records carry no stage or passage dates, and one model ID can appear in several records and formats."),
            el("li", null,
              "“Adherent” does not say whether a culture is 2D or 3D."),
            el("li", null,
              "These are verified catalog records of direct-from-patient cultures; they are separate from the PedDep cell-line screens shown elsewhere.")
          )
        );

        root.replaceChildren(header, controlsBar, kpiStrip, barsSection, caveat);
        if (focusKey) root.querySelector(`[data-fk="${focusKey}"]`)?.focus?.();
      }

      applyCancerFocus();
      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          const changed = nextCtx.changed || [];
          if (changed.includes("selectedDisease")) {
            applyCancerFocus();
            statusMessage = "";
            render();
          } else if (changed.includes("selectedModelId")) {
            render();
          }
        },
        unmount() {
          unmounted = true;
          container.replaceChildren();
        },
      };
    },
  });
})();
