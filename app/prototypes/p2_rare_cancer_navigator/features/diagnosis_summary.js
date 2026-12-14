(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-diagnosis-summary.");
  }

  function findBestDiseaseRow(rows, focusDisease, data) {
    if (!Array.isArray(rows) || !rows.length || !data) return null;
    const normTarget = typeof data.normalizeDisease === "function"
      ? data.normalizeDisease(focusDisease)
      : String(focusDisease || "").toLowerCase();
    const exact = rows.find((r) => {
      const normRow = typeof data.normalizeDisease === "function"
        ? data.normalizeDisease(r.cancerType)
        : String(r.cancerType || "").toLowerCase();
      return normRow === normTarget;
    });
    if (exact) return exact;
    if (typeof data.matchDisease === "function") {
      return rows.find((r) => data.matchDisease(r.cancerType, focusDisease)) || null;
    }
    return null;
  }

  function buildSummaryModel(data, rawSelected) {
    const focusDisease = data.resolveFocusDisease(rawSelected);
    const models = data.audit?.models || [];
    const matchedModels = models.filter((m) => data.matchDisease(m.disease, focusDisease));
    const mappedModels = matchedModels.filter((m) => m.mapped);
    const archivalModels = matchedModels.filter((m) => !m.mapped);
    const crisprMeasuredCount = matchedModels.filter((m) => m.screening === "measured").length;
    const listedModels = matchedModels.filter((m) => m.availability === "listed");
    const unknownAvailCount = matchedModels.filter((m) => m.availability === "unknown").length;

    const metRow = findBestDiseaseRow(data.metastasis?.rows || [], focusDisease, data);
    const scrRow = findBestDiseaseRow(data.screening?.rows || [], focusDisease, data);
    const drugs = data.screening?.drugs || [];
    const scoredDrugs = scrRow
      ? drugs
          .map((drug, idx) => ({
            drug,
            score: Array.isArray(scrRow.values) ? scrRow.values[idx] : scrRow.scores?.[drug],
          }))
          .filter((d) => d.score !== null && d.score !== undefined && Number.isFinite(Number(d.score)))
          .map((d) => ({drug: d.drug, score: Number(d.score)}))
          .sort((a, b) => a.score - b.score || a.drug.localeCompare(b.drug))
      : [];

    const culture = data.audit?.culture || {
      records: 650,
      uniqueModels: 486,
      complete: 462,
      known: 553,
      unresolved: 97,
      snapshot: "July 28, 2026",
    };
    const culturePct = culture.known ? ((culture.complete / culture.known) * 100).toFixed(1) : "—";

    return {
      rawSelected,
      focusDisease,
      isDefaultFallback: !rawSelected || !String(rawSelected).trim(),
      matchedModels,
      mappedModels,
      archivalModels,
      crisprMeasuredCount,
      listedModels,
      unknownAvailCount,
      metRow,
      scrRow,
      drugs,
      scoredDrugs,
      topDrug: scoredDrugs[0] || null,
      culture,
      culturePct,
    };
  }

  function renderMetricCard(el, badge, {key, title, tone, badgeText, value, note, meta}) {
    return el("article", {
      className: "cme-p2-summary-card",
      dataset: {summaryCard: key},
    },
    el("div", {className: "cme-p2-summary-card-head"},
      el("h3", {className: "cme-p2-summary-card-title"}, title),
      badge(badgeText, tone)
    ),
    el("div", {className: "cme-p2-summary-card-value"}, value),
    el("p", {className: "cme-p2-summary-card-note"}, note),
    meta ? el("p", {className: "cme-p2-summary-card-meta"}, meta) : null);
  }

  function buildCards(summary, isConcise, ui) {
    const {el, badge, formatNum} = ui;
    const {
      focusDisease,
      matchedModels,
      mappedModels,
      archivalModels,
      crisprMeasuredCount,
      listedModels,
      unknownAvailCount,
      metRow,
      scrRow,
      drugs,
      scoredDrugs,
      topDrug,
      culture,
      culturePct,
    } = summary;

    const archivalNames = archivalModels.map((m) => m.name);

    const card1 = renderMetricCard(el, badge, {
      key: "peddep-models",
      title: "Models Studied in PedDep",
      tone: matchedModels.length > 0 ? "verified" : "unknown",
      badgeText: matchedModels.length > 0 ? "PedDep 2021" : "0 in PedDep",
      value: `${matchedModels.length} cell ${matchedModels.length === 1 ? "line" : "lines"}`,
      note: isConcise
        ? `${matchedModels.length} / 82 PedDep models · ${mappedModels.length} mapped (26Q1) · ${archivalModels.length} archival (20Q1)${archivalNames.length ? " [" + archivalNames.join(", ") + "]" : ""}.`
        : matchedModels.length > 0
          ? `Dharia et al. (2021) tested ${matchedModels.length} laboratory cell ${matchedModels.length === 1 ? "line" : "lines"} for ${focusDisease}. ${mappedModels.length} map to the DepMap 26Q1 reference map${archivalModels.length ? `, and ${archivalModels.length} archival 20Q1 line (${archivalNames.join(", ")}) sits outside 26Q1` : ""}.`
          : `No cell lines for ${focusDisease} appear in the 82-model PedDep 2021 pediatric CRISPR cohort (which covers 13 pediatric tumor types). Adult or pan-cancer datasets below may still have rows.`,
      meta: matchedModels.length > 0
        ? `Sample IDs: ${matchedModels.slice(0, 4).map((m) => m.name).join(", ")}${matchedModels.length > 4 ? ` (+${matchedModels.length - 4} more)` : ""}`
        : "Cohort scope: 82 distinct DepMap IDs (79 mapped 26Q1, 3 archival 20Q1)",
    });

    const metLines = metRow ? metRow.nLines : 0;
    const hasLabMeasured = crisprMeasuredCount > 0 || Boolean(metRow);
    const labValue = crisprMeasuredCount > 0 && metRow
      ? `${crisprMeasuredCount} CRISPR · ${metLines} MetMap`
      : crisprMeasuredCount > 0
        ? `${crisprMeasuredCount} CRISPR lines`
        : metRow
          ? `${metLines} MetMap lines`
          : "0 matched rows";

    const card2 = renderMetricCard(el, badge, {
      key: "lab-measured",
      title: "Lab-Measured Evidence",
      tone: hasLabMeasured ? "verified" : "unknown",
      badgeText: hasLabMeasured ? "Measured in Lab" : "No Lab Row",
      value: labValue,
      note: isConcise
        ? `CRISPR screens: ${crisprMeasuredCount} PedDep line(s) measured. MetMap 500: ${metRow ? `${metLines} line(s) (${metRow.cancerType}, all5=${formatNum(metRow.potentials.all5, 2)}, ${metRow.pctMet.all5}% above −2)` : "No MetMap row"}.`
        : `${crisprMeasuredCount} PedDep ${crisprMeasuredCount === 1 ? "line has" : "lines have"} measured CRISPR gene-dependency screens in lab dishes. ${metRow ? `In MetMap 500 mouse studies (${metRow.cancerType}), ${metLines} barcoded cell lines were tracked across 5 organs (${metRow.pctMet.all5}% colonized above −2).` : `No MetMap 500 mouse organ-spread row matched ${focusDisease}.`}`,
      meta: metRow
        ? `MetMap organs: brain ${metRow.pctMet.brain}%, lung ${metRow.pctMet.lung}%, liver ${metRow.pctMet.liver}%, bone ${metRow.pctMet.bone}%, kidney ${metRow.pctMet.kidney}%`
        : "MetMap 500 covers 26 cancer types (≥5 cell lines each)",
    });

    const card3 = renderMetricCard(el, badge, {
      key: "predicted-drugs",
      title: "Computer-Predicted Drug Signals",
      tone: scrRow ? "predicted" : "unknown",
      badgeText: scrRow ? "Predicted Signal" : "No GDSC2 Row",
      value: scrRow ? `${scoredDrugs.length} / ${drugs.length} drugs` : "No GDSC2 row",
      note: isConcise
        ? scrRow && topDrug
          ? `GDSC2 (${scrRow.cancerType}): ${scoredDrugs.length}/${drugs.length} drugs scored · lowest z: ${topDrug.drug} (${formatNum(topDrug.score, 2)}). Lower negative z = stronger predicted sensitivity; not clinically validated.`
          : `No matching row in 24×25 GDSC2 release 8.5 predicted drug-sensitivity matrix.`
        : scrRow && topDrug
          ? `Matched to "${scrRow.cancerType}" in GDSC2 dish-assay predictions. Strongest predicted cell-killing signal (lowest z-score): ${topDrug.drug} (${formatNum(topDrug.score, 2)}). These are statistical model predictions in dishes, not treatment advice.`
          : `No matching cancer-type row for ${focusDisease} exists in the 24-cancer × 25-drug GDSC2 computational prediction table.`,
      meta: scrRow && scoredDrugs.length > 1
        ? `Next lowest z: ${scoredDrugs.slice(1, 3).map((d) => `${d.drug} (${formatNum(d.score, 2)})`).join(", ")}`
        : "GDSC2 v8.5 · held-out Spearman ≥ 0.3 compound panel",
    });

    const listedSummary = listedModels.length
      ? `${listedModels.map((m) => `${m.name} (${m.repository})`).join(", ")} listed; `
      : "";
    const card4 = renderMetricCard(el, badge, {
      key: "unknown-gaps",
      title: "Still Unknown / Needs Verification",
      tone: "warning",
      badgeText: "Needs Verification",
      value: matchedModels.length > 0
        ? `${unknownAvailCount} / ${matchedModels.length} unchecked`
        : "81 / 82 cohort unchecked",
      note: isConcise
        ? `Repository availability: ${matchedModels.length > 0 ? `${unknownAvailCount}/${matchedModels.length} unknown (${listedSummary}live stock unverified)` : "0 matched in PedDep; 81/82 cohort unknown, TC-71 at DSMZ ACC 516 listed"}. Growth: unknown per model (catalog aggregate ${culture.complete}/${culture.known} = ${culturePct}% has no per-model links).`
        : `${matchedModels.length > 0 ? `${unknownAvailCount} of ${matchedModels.length} matched cell lines have unverified repository stock (` + (listedSummary || "none catalog-checked yet") + "live stock & shipping still require verification). " : "Across the 82-model PedDep cohort, 81 models lack repository checks (only TC-71 at DSMZ ACC 516 is listed). "}Individual growth dates are unknown for every PedDep model; the catalog-wide ${culture.complete}/${culture.known} (${culturePct}%) expansion rate has no per-model links.`,
      meta: `Verified catalog snapshot: ${culture.snapshot} · ${culture.records} records (${culture.unresolved} unresolved) · Patient responses unknown`,
    });

    return [card1, card2, card3, card4];
  }

  CME.registerFeature({
    id: "p2-diagnosis-summary",
    prototype: "p2_rare_cancer_navigator",
    title: "Diagnosis & Evidence Overview",
    slot: "summary",
    category: "Patient & Family",
    variants: [
      {id: "plain-language", label: "Plain Language Guide"},
      {id: "clinical-concise", label: "Concise Evidence Summary"},
    ],
    defaultVariant: "plain-language",

    mount(container, ctx) {
      let currentCtx = ctx;
      const selectId = ctx.uid("diagnosis-select");
      const root = ctx.ui.el("section", {className: "cme-p2-summary-root"});
      const selectEl = ctx.ui.el("select", {
        id: selectId,
        className: "cme-p2-diagnosis-select",
        onChange: (ev) => {
          currentCtx.state.set({selectedDisease: ev.target.value});
        },
      });
      const focusNoteEl = ctx.ui.el("p", {className: "cme-p2-focus-note"});
      const disclaimerTextEl = ctx.ui.el("span", {className: "cme-p2-disclaimer-text"});
      const disclaimerEl = ctx.ui.el("div", {
        className: "cme-p2-disclaimer cme-evidence-notice",
        role: "note",
        dataset: {patientDisclaimer: "true"},
      },
      ctx.ui.badge("Research Evidence — Not Medical Advice", "warning"),
      disclaimerTextEl);

      const gridEl = ctx.ui.el("div", {className: "cme-p2-summary-grid"});
      const detailsBodyEl = ctx.ui.el("div", {className: "cme-p2-explainer-body"},
        ctx.ui.el("p", null,
          ctx.ui.el("strong", null, "What a cell line model CAN tell researchers: "),
          "How cancer cells survive gene knockouts in a lab dish (PedDep CRISPR screens), how barcoded cells colonize mouse organs (MetMap 500), and which compounds show statistical sensitivity patterns across model panels (GDSC2)."
        ),
        ctx.ui.el("p", null,
          ctx.ui.el("strong", null, "What a cell line model CANNOT tell you on its own: "),
          "Whether a drug will work or be safe in an individual patient, what dose is tolerable, how the immune system and surrounding healthy tissue respond, or whether a cell line is currently in stock or can grow reliably from a patient biopsy."
        )
      );
      const detailsEl = ctx.ui.el("details", {className: "cme-p2-explainer-details"},
        ctx.ui.el("summary", {className: "cme-p2-explainer-summary"},
          "What does a cell line model tell us — and what does it not tell us?"
        ),
        detailsBodyEl
      );

      const controlsEl = ctx.ui.el("div", {className: "cme-p2-summary-controls"},
        ctx.ui.el("div", {className: "cme-p2-select-group"},
          ctx.ui.el("label", {htmlFor: selectId, className: "cme-p2-select-label"}, "Choose a diagnosis to explore"),
          selectEl
        ),
        focusNoteEl
      );

      root.append(disclaimerEl, controlsEl, gridEl, detailsEl);
      container.replaceChildren(root);

      const populateDiseases = (diseases) => {
        const prevVal = selectEl.value;
        selectEl.replaceChildren(
          ctx.ui.el("option", {value: ""}, "Default overview (Ewing Sarcoma)"),
          ...diseases.map((d) => ctx.ui.el("option", {value: d}, d))
        );
        selectEl.value = prevVal;
      };

      let loadedDiseasesKey = "";

      const render = (nextCtx) => {
        currentCtx = nextCtx;
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";
        const isConcise = nextCtx.variant === "clinical-concise";

        const diseases = Array.isArray(data.allDiseases) ? data.allDiseases : [];
        const nextKey = diseases.join("\n");
        if (nextKey !== loadedDiseasesKey) {
          loadedDiseasesKey = nextKey;
          populateDiseases(diseases);
        }
        if (rawSelected && !diseases.includes(rawSelected)) {
          const extra = Array.from(selectEl.options).some((o) => o.value === rawSelected);
          if (!extra) selectEl.appendChild(nextCtx.ui.el("option", {value: rawSelected}, rawSelected));
        }
        selectEl.value = rawSelected;

        const summary = buildSummaryModel(data, rawSelected);
        disclaimerTextEl.textContent = isConcise
          ? "Preclinical research audit only (PedDep 2021, MetMap 500, GDSC2 v8.5). Does not diagnose, predict clinical efficacy, or replace oncology care."
          : "This guide summarizes published laboratory research models to help you and your family prepare questions for your care team. It does not offer medical advice or treatment recommendations.";

        focusNoteEl.textContent = summary.isDefaultFallback
          ? `Showing default rare pediatric example: ${summary.focusDisease}. Choose any diagnosis above to update all panels.`
          : `Focused diagnosis: ${summary.focusDisease}.`;

        gridEl.replaceChildren(...buildCards(summary, isConcise, nextCtx.ui));
      };

      render(ctx);

      return {
        update(nextCtx) {
          render(nextCtx);
        },
        unmount() {
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const data = ctx?.data;
      if (!data || !Array.isArray(data.audit?.models) || !data.audit.models.length) {
        return {ok: false, reason: "Missing audit.models array in ctx.data."};
      }
      if (!Array.isArray(data.screening?.rows) || !Array.isArray(data.metastasis?.rows)) {
        return {ok: false, reason: "Missing screening.rows or metastasis.rows in ctx.data."};
      }
      if (typeof data.resolveFocusDisease !== "function") {
        return {ok: false, reason: "Missing resolveFocusDisease helper in ctx.data."};
      }
      if (ctx.host) {
        const disclaimer = ctx.host.querySelector('[data-patient-disclaimer="true"]');
        if (!disclaimer) {
          return {ok: false, reason: "Missing [data-patient-disclaimer='true'] banner."};
        }
        const cards = ctx.host.querySelectorAll(".cme-p2-summary-card");
        if (cards.length !== 4) {
          return {ok: false, reason: `Expected 4 summary metric cards, found ${cards.length}.`};
        }
        const sel = ctx.host.querySelector("select");
        if (!sel) {
          return {ok: false, reason: "Missing diagnosis selector."};
        }
      }
      return {ok: true};
    },
  });
})();
