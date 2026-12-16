(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-evidence-explainer.");
  }

  // Below this predicted score the drug-response model counts a drug as a predicted hit (docs/SCREENING.md).
  const HIT_THRESHOLD = -1;

  const ORGAN_LABELS = [
    {key: "brain", label: "Brain"},
    {key: "lung", label: "Lung"},
    {key: "liver", label: "Liver"},
    {key: "bone", label: "Bone"},
    {key: "kidney", label: "Kidney"},
    {key: "all5", label: "All five combined"},
  ];

  const GENERIC_REF_TOKENS = new Set([
    "cancer", "cancers", "tumor", "tumors", "tumour", "tumours",
    "carcinoma", "sarcoma", "sarcomas", "type", "other", "solid",
    "blood", "cell", "cells", "adult", "diffuse", "high", "grade",
    "malignant", "non", "squamous", "tract", "gland", "germ",
    "small", "large", "of", "and", "the", "b",
  ]);

  const plural = (n, one, many) => (n === 1 ? one : many);
  const nameKey = (name) => CME.data.normalizeDisease(name).replace(/\bewings\b/g, "ewing");

  function formatLineage(lineage) {
    if (lineage === "CNS/Brain") return "Brain and spinal cord (CNS/Brain)";
    if (lineage === "Peripheral Nervous System") return "Nerves outside the brain and spine (Peripheral Nervous System)";
    return lineage;
  }

  function formatRelease(code) {
    if (code === "20Q1") return "early-2020 release (20Q1)";
    if (code === "26Q1") return "early-2026 release (26Q1)";
    return `data release (${code})`;
  }

  // A dataset may file this cancer under a differently spelled or broader group; say so rather than relabel it.
  const sameGroup = (row, focusDisease) => nameKey(row.cancerType) === nameKey(focusDisease);
  const groupName = (row, focusDisease) => (sameGroup(row, focusDisease) ? focusDisease : `“${row.cancerType}”`);

  function groupNote(row, focusDisease) {
    return sameGroup(row, focusDisease)
      ? ""
      : ` “${row.cancerType}” is the closest group in this dataset to ${focusDisease} and may be broader.`;
  }

  function extractFocusReferenceKeys(focusDisease) {
    const norm = CME.data.normalizeDisease(focusDisease);
    const tokens = norm.split(/\s+/).filter(Boolean);
    const keys = [];
    for (const tok of tokens) {
      if (tok.length >= 4 && !GENERIC_REF_TOKENS.has(tok)) {
        keys.push(tok === "ewings" ? "ewing" : tok);
      }
    }
    if (norm.includes("ewing")) keys.push("ewing");
    if (norm.includes("renal") || norm.includes("kidney")) {
      keys.push("renal", "kidney");
    }
    if (norm.includes("glioma") || norm.includes("glioblastoma")) {
      keys.push("glioma", "glioblastoma");
    }
    if (norm.includes("leukemia")) {
      keys.push("leukemia", "leukaemia");
    }
    return Array.from(new Set(keys));
  }

  function matchReferenceRows(refs, focusDisease) {
    const keys = extractFocusReferenceKeys(focusDisease);
    const matchingNumbers = new Set();
    if (!keys.length) return matchingNumbers;
    for (const ref of refs) {
      const normCit = CME.data.normalizeDisease(ref.citation);
      if (keys.some((k) => normCit.includes(k))) {
        matchingNumbers.add(ref.number);
      }
    }
    return matchingNumbers;
  }

  function computeEvidenceState(data, focusDisease) {
    const allModels = data.audit?.models || [];
    const matchedModels = allModels.filter((m) => data.matchDisease(m.disease, focusDisease));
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

    const culture = data.audit?.culture || null;
    const culturePct = culture && culture.known ? ((culture.complete / culture.known) * 100).toFixed(1) : null;
    const allRefs = data.references?.rows || [];
    const matchingRefNumbers = matchReferenceRows(allRefs, focusDisease);

    return {
      focusDisease,
      allModels,
      matchedModels,
      unknownAvailMatched: matchedModels.filter((m) => m.availability === "unknown").length,
      listedMatched: matchedModels.filter((m) => m.availability === "listed"),
      unknownAvailCohort: allModels.filter((m) => m.availability === "unknown").length,
      listedCohort: allModels.filter((m) => m.availability === "listed"),
      metRow,
      metCount: (data.metastasis?.rows || []).length,
      scrRow,
      scrCount: (data.screening?.rows || []).length,
      drugCount: drugs.length,
      scoredDrugs,
      topDrugs: scoredDrugs.slice(0, 6),
      hitCount: scoredDrugs.filter((d) => d.score < HIT_THRESHOLD).length,
      culture,
      culturePct,
      allRefs,
      matchingRefNumbers,
      studyUrl: data.audit?.sources?.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/",
    };
  }

  function renderSupplyLine(m, ui) {
    const {el, link} = ui;
    if (m.availability === "listed") {
      return el("p", {className: "cme-p2-model-supply", dataset: {supply: "listed"}},
        "Research cell bank catalog: ",
        m.repositoryUrl ? link(m.repository || "catalog entry", m.repositoryUrl) : (m.repository || "catalog entry"),
        m.repositoryChecked ? ` (checked ${m.repositoryChecked}; current stock not confirmed)` : " (current stock not confirmed)"
      );
    }
    return el("p", {
      className: "cme-p2-model-supply",
      dataset: {supply: "unknown"},
      title: "Nobody has checked yet whether a public cell bank supplies these cells to researchers.",
    }, "Research cell bank supply: not checked yet");
  }

  function renderMeasuredLayered(ev, ui) {
    const {el, link, formatNum} = ui;
    const wrap = el("div", {className: "cme-p2-tier-body"});
    const n = ev.matchedModels.length;

    // Part A: cell lines in the pediatric dependency study
    const modelsBlock = el("div", {className: "cme-p2-subblock"},
      el("h4", {className: "cme-p2-subhead"},
        n > 0 ? `Lab-grown cell lines in the gene study (${n} of ${ev.allModels.length})` : "Lab-grown cell lines in the gene study"
      )
    );

    if (n > 0) {
      const screened = ev.matchedModels.filter((m) => m.screening === "measured").length;
      modelsBlock.appendChild(el("p", {className: "cme-p2-tier-note"},
        `A 2021 study of ${ev.allModels.length} childhood-cancer cell lines (PedDep 2021, Dharia et al.) included ${n === 1 ? "one" : n} from ${ev.focusDisease}. `,
        screened === n
          ? `${n === 1 ? "It was" : `All ${n} were`} tested with a CRISPR screen—an experiment that switches off genes one at a time to find which ones the cancer cells cannot live without. `
          : `${screened} of ${n} were tested with a CRISPR screen—an experiment that switches off genes one at a time to find which ones the cancer cells cannot live without. `,
        "Each code starting with “ACH-” is a lookup ID in DepMap, a public research database of these experiments on about 1,200 cancer cell lines, so a doctor or scientist can find the exact cells. ",
        link("Read the published study", ev.studyUrl)
      ));
      const list = el("ul", {className: "cme-p2-model-grid"});
      for (const m of ev.matchedModels) {
        const tissueLabel = formatLineage(m.lineage);
        list.appendChild(el("li", {className: "cme-p2-model-card"},
          el("div", {className: "cme-p2-model-head"},
            el("strong", {className: "cme-p2-model-name"}, m.name),
            el("code", {className: "cme-p2-code", title: "DepMap lookup ID for researchers"}, m.id)
          ),
          el("p", {className: "cme-p2-model-origin"},
            nameKey(m.disease) === nameKey(ev.focusDisease) ? `Body tissue: ${tissueLabel}` : `Body tissue: ${tissueLabel} · listed as ${m.disease}`),
          renderSupplyLine(m, ui),
          m.mapped
            ? null
            : el("p", {className: "cme-p2-model-supply"}, `Found only in the study’s older ${formatRelease(m.annotationRelease)}, not in DepMap’s early-2026 release (26Q1).`)
        ));
      }
      modelsBlock.appendChild(list);
    } else {
      modelsBlock.appendChild(el("p", {className: "cme-p2-empty-note"},
        `The 2021 study of ${ev.allModels.length} childhood-cancer cell lines (PedDep 2021, Dharia et al.) did not include ${ev.focusDisease}, so this guide has no gene-screen results for it. Other research may still exist—your care team or a patient support group can help you find it. `,
        link("Read the published study", ev.studyUrl)
      ));
    }

    // Part B: MetMap 500
    const metBlock = el("div", {className: "cme-p2-subblock"},
      el("h4", {className: "cme-p2-subhead"},
        ev.metRow
          ? `Which organs the cells spread to in mice (${ev.metRow.nLines} cell ${plural(ev.metRow.nLines, "line", "lines")})`
          : "Which organs the cells spread to in mice"
      )
    );

    if (ev.metRow) {
      const nLines = ev.metRow.nLines;
      metBlock.appendChild(el("p", {className: "cme-p2-tier-note"},
        `In the MetMap 500 mouse study, researchers put ${nLines} ${groupName(ev.metRow, ev.focusDisease)} cell ${plural(nLines, "line", "lines")} into mice and measured which of five organs the cells spread to.${groupNote(ev.metRow, ev.focusDisease)} Each bar shows what percent of those ${nLines} cell ${plural(nLines, "line", "lines")} passed the study’s cut-off for spreading to that organ.`
      ));
      const organGrid = el("ul", {className: "cme-p2-organ-grid"});
      for (const {key, label} of ORGAN_LABELS) {
        const pot = ev.metRow.potentials[key];
        const pct = ev.metRow.pctMet[key];
        const clampedPct = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
        organGrid.appendChild(el("li", {className: "cme-p2-organ-tile", dataset: {organ: key}},
          el("div", {className: "cme-p2-organ-head"},
            el("strong", null, label),
            el("span", {className: "cme-p2-organ-pct"}, `${clampedPct}%`)
          ),
          el("div", {className: "cme-p2-bar-track", "aria-hidden": "true"},
            el("div", {className: "cme-p2-bar-fill cme-p2-bar-measured", style: {width: `${clampedPct}%`}})
          ),
          el("span", {
            className: "cme-p2-organ-pot",
            title: "Average spread score (log₁₀ metastatic potential): higher means more cells reached that organ. Above −2 counts as spreading; near −4 means not detected.",
          }, `of ${nLines} cell ${plural(nLines, "line", "lines")} · spread score ${formatNum(pot, 2)}`)
        ));
      }
      metBlock.appendChild(organGrid);
      metBlock.appendChild(el("p", {className: "cme-p2-scale-note"},
        el("strong", null, "How to read this. "),
        "Each cell line gets a spread score for each organ (called “metastatic potential,” on a log₁₀ scale where higher numbers mean more cells reached that organ). A score above −2 counts as spreading; a score near −4 means no spread was found. Remember, these are lab-grown cells in mice—they do not predict where a person’s cancer will spread."
      ));
    } else {
      metBlock.appendChild(el("p", {className: "cme-p2-empty-note"},
        `The MetMap 500 mouse study put cancer cells into mice to measure organ spread across ${ev.metCount} cancer groups. ${ev.focusDisease} is not one of them, so there are no mouse results to show. This says nothing about how the cancer behaves in people.`
      ));
    }

    wrap.append(modelsBlock, metBlock);
    return wrap;
  }

  function renderPredictedSection(ev, ui) {
    const {el, formatNum} = ui;
    const body = el("div", {className: "cme-p2-tier-body"});

    if (!ev.scrRow || !ev.topDrugs.length) {
      body.appendChild(el("p", {className: "cme-p2-empty-note"},
        `The computer drug estimates in this guide cover ${ev.scrCount} cancer groups and ${ev.drugCount} drugs. ${ev.focusDisease} is not included, so there are no drug estimates to show. That is simply a limit of this dataset, not a finding about treatment.`
      ));
      return body;
    }

    body.appendChild(el("p", {className: "cme-p2-tier-note"},
      `The computer program scored ${ev.scoredDrugs.length} drugs for ${groupName(ev.scrRow, ev.focusDisease)} cells in a lab dish.${groupNote(ev.scrRow, ev.focusDisease)} Lower (more negative) scores mean a stronger estimated effect, and below −1 counts as a predicted hit: `,
      ev.hitCount > 0
        ? `${ev.hitCount} of ${ev.scoredDrugs.length} scored below −1. `
        : `none scored below −1. `,
      `Here are the ${ev.topDrugs.length} strongest estimated effects (lowest predicted z-scores first).`
    ));

    const maxNeg = Math.max(1, ...ev.topDrugs.map((d) => (d.score < 0 ? Math.abs(d.score) : 0)));
    const list = el("ol", {className: "cme-p2-drug-grid"});
    ev.topDrugs.forEach((item, idx) => {
      const strengthPct = item.score < 0
        ? Math.min(100, Math.max(8, Math.round((Math.abs(item.score) / maxNeg) * 100)))
        : 0;
      const signalLabel = item.score < HIT_THRESHOLD
        ? "Below −1: predicted hit in a lab dish (untested)"
        : item.score < 0
          ? "Between −1 and 0: slightly stronger effect than typical (untested)"
          : "0 or above: no stronger than typical cancer cells";
      list.appendChild(el("li", {className: "cme-p2-drug-card"},
        el("div", {className: "cme-p2-drug-head"},
          el("span", {className: "cme-p2-drug-rank"}, `${idx + 1}.`),
          el("strong", {className: "cme-p2-drug-name"}, item.drug),
          el("span", {
            className: "cme-p2-score",
            title: "Predicted drug score (z-score): lower (more negative) means a stronger estimated effect in a lab dish; below −1 counts as a predicted hit.",
          }, `score ${formatNum(item.score, 2)}`)
        ),
        el("div", {className: "cme-p2-bar-track", "aria-hidden": "true"},
          el("div", {className: "cme-p2-bar-fill cme-p2-bar-predicted", style: {width: `${strengthPct}%`}})
        ),
        el("span", {className: "cme-p2-drug-meta"}, signalLabel)
      ));
    });
    body.appendChild(list);

    body.appendChild(el("p", {className: "cme-p2-scale-note"},
      el("strong", null, "How to read this. "),
      "Each number is a predicted drug score (z-score): a computer estimate of how strongly a drug would affect these cancer cells in a lab dish compared with a typical cancer cell line. Lower (more negative) means a stronger estimated effect, and below −1 counts as a predicted hit. The computer program learned from a public lab drug-testing database (GDSC2, Genomics of Drug Sensitivity in Cancer, release 8.5). Drug names appear as listed there—some are early research chemicals known only by a code. None of these estimates were tested in the lab or in patients, and nothing here is medical advice or a treatment recommendation."
    ));

    return body;
  }

  function renderUnknownSection(ev, ui) {
    const {el, badge} = ui;
    const n = ev.matchedModels.length;
    const total = ev.allModels.length;
    const listedText = (models) => models
      .map((m) => `${m.name} (${m.repository}${m.repositoryChecked ? `, checked ${m.repositoryChecked}` : ""})`)
      .join(", ");

    const gaps = [
      {
        topic: "How any of this works in people",
        status: "Not measured here",
        detail: "Gene tests in a lab dish, spread in mice, and computer estimates do not measure safe doses, side effects, how the body handles a drug, how the immune system reacts, or whether patients actually benefit. Those answers come from studies in patients (clinical trials) and from your care team.",
      },
      {
        topic: n > 0 ? "Whether researchers can get these cell lines" : "Whether researchers can get the study’s cell lines",
        status: n > 0
          ? `${ev.unknownAvailMatched} of ${n} not checked`
          : `${ev.unknownAvailCohort} of ${total} not checked`,
        detail: n > 0
          ? `For ${ev.unknownAvailMatched === n ? (n === 1 ? `the one ${ev.focusDisease} cell line` : `all ${n} ${ev.focusDisease} cell lines`) : `${ev.unknownAvailMatched} of the ${n} ${ev.focusDisease} cell lines`}, nobody has checked whether a public research cell bank supplies ${plural(ev.unknownAvailMatched, "it", "them")}.${ev.listedMatched.length ? ` ${listedText(ev.listedMatched)} ${plural(ev.listedMatched.length, "appears", "appear")} in a cell bank catalog, but current stock and shipping still need to be confirmed.` : ""} This matters for researchers planning new lab work, not for your treatment.`
          : `No ${ev.focusDisease} cell lines were in the 2021 study (PedDep 2021). Across all ${total} cell lines in that study, ${ev.unknownAvailCohort} have not been checked against a research cell bank${ev.listedCohort.length ? `; only ${listedText(ev.listedCohort)} ${plural(ev.listedCohort.length, "has", "have")} a catalog listing` : ""}.`,
      },
      {
        topic: "How reliably new cancer cell lines grow",
        status: `Unknown for all ${total} cell lines`,
        detail: `There is no record of how long any of the ${total} study cell lines took to grow.${ev.culture ? ` A separate catalog of ${ev.culture.records} verified lab cultures grown directly from patient tumor tissue (snapshot ${ev.culture.snapshot}) gives a rough picture. Of ${ev.culture.known} cultures that reached a final result, ${ev.culture.complete} (${ev.culturePct}%) reached “expansion complete”—meaning the culture grew enough to be stored and shared—and the rest were stopped; ${ev.culture.unresolved} had no final result yet. Because that catalog includes only verified records across all cancer types together and cannot be linked to the cell lines above, it does not show the odds that any one patient’s sample will grow in a lab.` : ""}`,
      },
    ];

    const list = el("div", {className: "cme-p2-unknown-grid"});
    for (const g of gaps) {
      list.appendChild(el("article", {className: "cme-p2-unknown-card"},
        el("div", {className: "cme-p2-unknown-head"},
          el("h4", {className: "cme-p2-subhead"}, g.topic),
          badge(g.status, "unknown")
        ),
        el("p", null, g.detail)
      ));
    }
    return el("div", {className: "cme-p2-tier-body"}, list);
  }

  function refLabel(ref) {
    const pmc = String(ref.pmc || "").trim();
    return pmc && pmc !== String(ref.number)
      ? `Reference ${ref.number} (listed as #${pmc} in the free PubMed Central / PMC copy)`
      : `Reference ${ref.number}`;
  }

  function refLink(ref, ui) {
    if (!ref.url) return null;
    const a = ui.link("Open paper", ref.url);
    a.setAttribute("aria-label", `Open research paper for reference ${ref.number} (opens in a new tab)`);
    return a;
  }

  function renderReferencesDetails(ev, ui, isOpen, onToggle) {
    const {el, badge} = ui;
    const matchingRefs = ev.allRefs.filter((r) => ev.matchingRefNumbers.has(r.number));

    const matchingList = matchingRefs.length
      ? el("div", {className: "cme-p2-ref-matches"},
          el("h4", {className: "cme-p2-subhead"}, `Papers that mention ${ev.focusDisease} in their title or listing (${matchingRefs.length})`),
          el("ul", {className: "cme-p2-ref-list"},
            ...matchingRefs.map((ref) =>
              el("li", {className: "cme-p2-ref-item is-match"},
                el("span", {className: "cme-p2-ref-meta"}, refLabel(ref)),
                el("span", {className: "cme-p2-ref-citation"}, ref.citation),
                refLink(ref, ui)
              )
            )
          )
        )
      : el("p", {className: "cme-p2-empty-note"},
          `None of the ${ev.allRefs.length} papers cited by the 2021 study mentions ${ev.focusDisease} in its title or listing. You can still browse the full list below.`
        );

    const allList = el("ol", {className: "cme-p2-ref-list cme-p2-ref-all"},
      ...ev.allRefs.map((ref) => {
        const isMatch = ev.matchingRefNumbers.has(ref.number);
        return el("li", {
          className: `cme-p2-ref-item${isMatch ? " is-match" : ""}`,
          value: ref.number,
        },
        isMatch ? el("span", {className: "cme-p2-ref-meta"}, badge(`Mentions ${ev.focusDisease}`, "info")) : null,
        el("span", {className: "cme-p2-ref-citation"}, ref.citation),
        refLink(ref, ui));
      })
    );

    return el("details", {className: "cme-p2-refs-details", open: isOpen, onToggle},
      el("summary", {className: "cme-p2-refs-summary"},
        `Research papers cited by the 2021 study (${matchingRefs.length} mention ${ev.focusDisease} · ${ev.allRefs.length} in total)`
      ),
      el("div", {className: "cme-p2-refs-body"},
        el("p", {className: "cme-p2-tier-note"},
          "These are the published studies cited by the 2021 childhood-cancer gene study (PedDep 2021, Dharia et al.). They are technical papers written for scientists—your cancer doctor (oncologist) can help judge whether any apply to you. Each link opens the publisher’s page in a new tab."
        ),
        matchingList,
        el("h4", {className: "cme-p2-subhead"}, `All ${ev.allRefs.length} cited papers`),
        allList
      )
    );
  }

  CME.registerFeature({
    id: "p2-evidence-explainer",
    prototype: "p2_rare_cancer_navigator",
    title: "What Lab Studies & Computer Estimates Show",
    slot: "primary",

    mount(container, ctx) {
      const root = ctx.ui.el("div", {className: "cme-p2-explainer-root"});
      container.replaceChildren(root);
      let refsOpen = false;

      const render = (nextCtx) => {
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";
        const focusDisease = data.resolveFocusDisease(rawSelected);
        const ev = computeEvidenceState(data, focusDisease);
        const {el, badge} = nextCtx.ui;

        const intro = el("header", {className: "cme-p2-section-head"},
          el("h2", {className: "cme-p2-section-title"}, `What the evidence means for ${focusDisease}`),
          el("p", {className: "cme-p2-section-lead"},
            "This section separates hard lab results from computer guesses so you can see what was measured in the lab, what a computer program estimated, and what is still unknown.",
            rawSelected ? null : ` Because no cancer type is chosen yet, ${focusDisease} is shown as an example.`
          )
        );

        const secMeasured = el("section", {
          className: "cme-p2-tier cme-p2-tier-measured",
          dataset: {evidenceTier: "measured"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            el("h3", {className: "cme-p2-tier-title"}, "1. What researchers measured in the lab"),
            badge("Measured in lab", "verified")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            "These results come from real experiments on cancer cells in lab dishes and in mice. They are the firmest facts on this page, but they still describe lab-grown cells, not patients."
          )
        ),
        renderMeasuredLayered(ev, nextCtx.ui));

        const secPredicted = el("section", {
          className: "cme-p2-tier cme-p2-tier-predicted",
          dataset: {evidenceTier: "predicted"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            el("h3", {className: "cme-p2-tier-title"}, "2. What a computer program estimated"),
            badge("Computer estimate", "predicted")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            "Computer estimates of how strongly each drug would affect this cancer’s cells in a lab dish compared with a typical cancer cell line. Nobody ran these tests in a lab or in patients—a computer program (statistical model) calculated them."
          )
        ),
        renderPredictedSection(ev, nextCtx.ui));

        const secUnknown = el("section", {
          className: "cme-p2-tier cme-p2-tier-unknown",
          dataset: {evidenceTier: "unknown"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            el("h3", {className: "cme-p2-tier-title"}, "3. What is still unknown"),
            badge("Still unknown", "unknown")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            "Important questions this lab data cannot answer, so you can see where lab research stops and medical care begins. The first one matters most."
          )
        ),
        renderUnknownSection(ev, nextCtx.ui));

        root.replaceChildren(
          intro,
          secMeasured,
          secPredicted,
          secUnknown,
          renderReferencesDetails(ev, nextCtx.ui, refsOpen, (event) => {
            refsOpen = Boolean(event.target.open);
          })
        );
      };

      render(ctx);

      return {
        update(nextCtx) {
          // Only the cancer focus changes what this module shows.
          if (Array.isArray(nextCtx.changed) && !nextCtx.changed.includes("selectedDisease")) return;
          render(nextCtx);
        },
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
