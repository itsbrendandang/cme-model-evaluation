(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-diagnosis-summary.");
  }

  // Below this predicted score the drug-response model counts a drug as a predicted hit (docs/SCREENING.md).
  const HIT_THRESHOLD = -1;

  const plural = (n, one, many) => (n === 1 ? one : many);

  // "Ewing Sarcoma" and "Ewing's Sarcoma" are the same cancer spelled two ways across the datasets.
  const nameKey = (data, name) => data.normalizeDisease(name).replace(/\bewings\b/g, "ewing");

  // A dataset may file this cancer under a differently spelled or broader group; say so rather than relabel it.
  function groupName(data, row, focusDisease) {
    return nameKey(data, row.cancerType) === nameKey(data, focusDisease) ? focusDisease : `“${row.cancerType}”`;
  }

  function groupNote(data, row, focusDisease) {
    return nameKey(data, row.cancerType) === nameKey(data, focusDisease)
      ? ""
      : ` (the closest group in that dataset to ${focusDisease})`;
  }

  function buildSummaryModel(data, rawSelected) {
    const focusDisease = data.resolveFocusDisease(rawSelected);
    const models = data.audit?.models || [];
    const matchedModels = models.filter((m) => data.matchDisease(m.disease, focusDisease));
    const listedModels = matchedModels.filter((m) => m.availability === "listed");
    const unknownAvailCount = matchedModels.filter((m) => m.availability === "unknown").length;

    const metRow = data.findDiseaseRow(data.metastasis?.rows || [], focusDisease);
    const scrRow = data.findDiseaseRow(data.screening?.rows || [], focusDisease);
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

    return {
      rawSelected,
      focusDisease,
      isExample: !rawSelected || !String(rawSelected).trim(),
      totalModels: models.length,
      matchedModels,
      listedModels,
      unknownAvailCount,
      metRow,
      metCount: (data.metastasis?.rows || []).length,
      scrRow,
      scrCount: (data.screening?.rows || []).length,
      drugs,
      scoredDrugs,
      hitCount: scoredDrugs.filter((d) => d.score < HIT_THRESHOLD).length,
      sourcesWithData: [matchedModels.length > 0, Boolean(metRow), Boolean(scrRow)].filter(Boolean).length,
    };
  }

  function renderMetricCard(el, badge, {key, title, tone, badgeText, value, note, meta}) {
    return el("article", {
      className: "cme-p2-summary-card",
      dataset: {summaryCard: key, tone},
    },
    el("div", {className: "cme-p2-summary-card-head"},
      el("h3", {className: "cme-p2-summary-card-title"}, title),
      badge(badgeText, tone)
    ),
    el("div", {className: "cme-p2-summary-card-value"}, value),
    el("p", {className: "cme-p2-summary-card-note"}, note),
    meta ? el("p", {className: "cme-p2-summary-card-meta"}, meta) : null);
  }

  function buildCards(summary, data, ui) {
    const {el, badge, formatNum} = ui;
    const {
      focusDisease,
      totalModels,
      matchedModels,
      listedModels,
      unknownAvailCount,
      metRow,
      metCount,
      scrRow,
      scrCount,
      drugs,
      scoredDrugs,
      hitCount,
    } = summary;
    const n = matchedModels.length;

    const card1 = renderMetricCard(el, badge, {
      key: "peddep-models",
      title: "Cell lines studied",
      tone: n > 0 ? "verified" : "unknown",
      badgeText: n > 0 ? "Measured in the lab" : "Not in this study",
      value: n > 0 ? `${n} cell ${plural(n, "line", "lines")}` : "None",
      note: n > 0
        ? `A 2021 study of childhood cancers (Dharia et al.) tested ${n} ${focusDisease} cell ${plural(n, "line", "lines")}, out of ${totalModels} in the whole study. It switched off genes one at a time to find which ones the cancer cells need to survive.`
        : `The 2021 study of childhood cancers used in this guide (Dharia et al., ${totalModels} cell lines) did not include ${focusDisease}. That is a gap in this one study, not a statement about your care.`,
      meta: n > 0
        ? `Cell line names: ${matchedModels.slice(0, 4).map((m) => m.name).join(", ")}${n > 4 ? ` and ${n - 4} more` : ""}`
        : "The mouse study and computer predictions may still cover it; see the next two cards.",
    });

    const metLines = metRow ? metRow.nLines : 0;
    const card2 = renderMetricCard(el, badge, {
      key: "lab-measured",
      title: "Spread studied in mice",
      tone: metRow ? "verified" : "unknown",
      badgeText: metRow ? "Measured in mice" : "Not in this study",
      value: metRow ? `${metLines} cell ${plural(metLines, "line", "lines")}` : "None",
      note: metRow
        ? `A mouse study (MetMap 500) tracked ${metLines} ${groupName(data, metRow, focusDisease)} cell ${plural(metLines, "line", "lines")}${groupNote(data, metRow, focusDisease)} to see whether they spread to the brain, lung, liver, bone or kidney. With the five organs combined, ${metRow.pctMet.all5 > 0 ? `${metRow.pctMet.all5}% of them were` : "none of them was"} counted as spreading.`
        : `The mouse study used in this guide (MetMap 500) groups its cell lines into ${metCount} cancer types, and ${focusDisease} is not one of them.`,
      meta: metRow
        ? "This shows how lab-grown cells behave in mice. It does not predict where a person’s cancer will spread."
        : "No mouse spread results are shown for this cancer type.",
    });

    const card3 = renderMetricCard(el, badge, {
      key: "predicted-drugs",
      title: "Computer drug predictions",
      tone: scrRow ? "predicted" : "unknown",
      badgeText: scrRow ? "Computer prediction" : "Not in this dataset",
      value: scrRow ? `${scoredDrugs.length} drugs scored` : "None",
      note: scrRow
        ? `A computer model estimated how sensitive ${groupName(data, scrRow, focusDisease)} cell lines${groupNote(data, scrRow, focusDisease)} would be to each of ${drugs.length} drugs in a lab dish. ${hitCount > 0 ? `${hitCount} of ${scoredDrugs.length} scored below −1, the model’s cut-off for a predicted effect.` : `None of the ${scoredDrugs.length} scored below −1, the model’s cut-off for a predicted effect.`} These are estimates, not treatment options.`
        : `The computer predictions in this guide cover ${scrCount} cancer types and ${drugs.length} drugs, and ${focusDisease} is not one of those cancer types.`,
      meta: scrRow && scoredDrugs.length
        ? `Lowest scores: ${scoredDrugs.slice(0, 3).map((d) => `${d.drug} (${formatNum(d.score, 2)})`).join(", ")}`
        : "No drug predictions are shown for this cancer type.",
    });

    const listedText = listedModels.length
      ? ` ${listedModels.map((m) => `${m.name} is listed by ${m.repository}`).join("; ")}, but current stock is not confirmed.`
      : "";
    const card4 = renderMetricCard(el, badge, {
      key: "unknown-gaps",
      title: "Still unknown",
      tone: "warning",
      badgeText: "Not known from this data",
      value: "Effect in people",
      note: "Nothing on this page was measured in patients. It cannot show whether a treatment works, what dose is safe, or what side effects to expect. Only clinical studies and your care team can speak to that.",
      meta: n > 0
        ? `Also unchecked: whether a cell bank currently supplies ${unknownAvailCount === n ? (n === 1 ? "this cell line" : `any of the ${n} cell lines`) : `${unknownAvailCount} of the ${n} cell lines`}.${listedText}`
        : "Ask your care team which studies in patients apply to your diagnosis.",
    });

    return [card1, card2, card3, card4];
  }

  CME.registerFeature({
    id: "p2-diagnosis-summary",
    prototype: "p2_rare_cancer_navigator",
    title: "Diagnosis & Evidence Overview",
    slot: "summary",

    mount(container, ctx) {
      let currentCtx = ctx;
      const {el, badge} = ctx.ui;
      const selectId = ctx.uid("diagnosis-select");
      const noteId = ctx.uid("diagnosis-note");
      const root = el("section", {className: "cme-p2-summary-root"});
      const selectEl = el("select", {
        id: selectId,
        className: "cme-p2-diagnosis-select",
        "aria-describedby": noteId,
        onChange: (ev) => {
          currentCtx.state.set({selectedDisease: ev.target.value});
        },
      });
      const focusNoteEl = el("p", {className: "cme-p2-focus-note", id: noteId, role: "status"});
      const disclaimerEl = el("div", {
        className: "cme-p2-disclaimer",
        role: "note",
        dataset: {patientDisclaimer: "true"},
      },
      badge("Research information, not medical advice", "warning"),
      el("span", {className: "cme-p2-disclaimer-text"},
        "This guide explains published laboratory research so you and your family can prepare questions for your care team. It cannot diagnose, predict how you will do, or recommend a treatment."
      ));

      const headingEl = el("h2", {className: "cme-p2-section-title"});
      const gridEl = el("div", {className: "cme-p2-summary-grid"});
      const nextStepEl = el("p", {className: "cme-p2-next-step"});
      const detailsEl = el("details", {className: "cme-p2-explainer-details"},
        el("summary", {className: "cme-p2-explainer-summary"},
          "What is a cell line, and what can it tell us?"
        ),
        el("div", {className: "cme-p2-explainer-body"},
          el("p", null,
            el("strong", null, "A cell line "),
            "is a set of cancer cells that came from one person’s tumor, often many years ago, and has been kept growing in laboratories ever since. Researchers use cell lines because the same cells can be tested again and again."
          ),
          el("p", null,
            el("strong", null, "What cell lines can show: "),
            "which genes the cancer cells need to survive in a dish, how the cells spread when placed in mice, and which drugs slow or kill the cells in a dish."
          ),
          el("p", null,
            el("strong", null, "What they cannot show: "),
            "whether a drug will work or be safe for a person, what dose is tolerable, or how the immune system and healthy tissue respond. A cell line is also not your tumor: it may differ from it in important ways."
          )
        )
      );

      const controlsEl = el("div", {className: "cme-p2-summary-controls"},
        el("div", {className: "cme-p2-select-group"},
          el("label", {htmlFor: selectId, className: "cme-p2-select-label"}, "Cancer type"),
          selectEl
        ),
        focusNoteEl
      );

      root.append(disclaimerEl, controlsEl, headingEl, gridEl, nextStepEl, detailsEl);
      container.replaceChildren(root);

      const populateDiseases = (diseases, data) => {
        const seen = new Set();
        const unique = diseases.filter((d) => {
          const key = nameKey(data, d);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        selectEl.replaceChildren(
          el("option", {value: ""}, "Choose a cancer type…"),
          ...unique.map((d) => el("option", {value: d}, d))
        );
      };

      let loadedDiseasesKey = "";

      const render = (nextCtx) => {
        currentCtx = nextCtx;
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";

        const diseases = Array.isArray(data.allDiseases) ? data.allDiseases : [];
        const nextKey = diseases.join("\n");
        if (nextKey !== loadedDiseasesKey) {
          loadedDiseasesKey = nextKey;
          populateDiseases(diseases, data);
        }
        if (rawSelected && !Array.from(selectEl.options).some((o) => o.value === rawSelected)) {
          selectEl.appendChild(nextCtx.ui.el("option", {value: rawSelected}, rawSelected));
        }
        selectEl.value = rawSelected;

        const summary = buildSummaryModel(data, rawSelected);
        root.dataset.example = summary.isExample ? "true" : "false";

        if (summary.isExample) {
          focusNoteEl.replaceChildren(
            el("strong", null, "Start here. "),
            `No cancer type is chosen yet, so everything below uses ${summary.focusDisease} as an example. Choose a cancer type to see what the research data holds for it.`
          );
        } else if (summary.sourcesWithData <= 1) {
          focusNoteEl.replaceChildren(
            `Showing ${summary.focusDisease}. `,
            el("strong", null, `Only ${summary.sourcesWithData} of the 3 research sources in this guide ${plural(summary.sourcesWithData, "includes", "include")} it. `),
            "Little laboratory data here is common for rare cancers and says nothing about your care. The brief at the end of the page suggests questions to ask instead."
          );
        } else {
          focusNoteEl.replaceChildren(
            `Showing ${summary.focusDisease}. ${summary.sourcesWithData} of the 3 research sources in this guide include it.`
          );
        }

        headingEl.textContent = summary.isExample
          ? `At a glance: ${summary.focusDisease} (example)`
          : `At a glance: ${summary.focusDisease}`;
        gridEl.replaceChildren(...buildCards(summary, data, nextCtx.ui));
        nextStepEl.textContent = "Next: the sections below explain each of these in more detail, then help you build a list of questions to take to your oncologist.";
      };

      render(ctx);

      return {
        update(nextCtx) {
          // Only the cancer focus changes what this module shows.
          if (Array.isArray(nextCtx.changed) && !nextCtx.changed.includes("selectedDisease")) {
            currentCtx = nextCtx;
            return;
          }
          render(nextCtx);
        },
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
