(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-evidence-explainer.");
  }

  const NEGATIVE_Z_NOTE =
    "Negative z means stronger cell-killing signal in dish assays — computer prediction from GDSC2, not a clinical recommendation.";

  const ORGAN_LABELS = [
    {key: "brain", label: "Brain"},
    {key: "lung", label: "Lung"},
    {key: "liver", label: "Liver"},
    {key: "bone", label: "Bone"},
    {key: "kidney", label: "Kidney"},
    {key: "all5", label: "All 5 organs (combined)"},
  ];

  const GENERIC_REF_TOKENS = new Set([
    "cancer", "cancers", "tumor", "tumors", "tumour", "tumours",
    "carcinoma", "sarcoma", "sarcomas", "type", "other", "solid",
    "blood", "cell", "cells", "adult", "diffuse", "high", "grade",
    "malignant", "non", "squamous", "tract", "gland", "germ",
    "small", "large", "of", "and", "the", "b",
  ]);

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("’", "'")
      .replaceAll("'s", "s")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function findBestDiseaseRow(rows, focusDisease, data) {
    if (!Array.isArray(rows) || !rows.length || !data) return null;
    const normTarget = typeof data.normalizeDisease === "function"
      ? data.normalizeDisease(focusDisease)
      : normalizeText(focusDisease);
    const exact = rows.find((r) => {
      const normRow = typeof data.normalizeDisease === "function"
        ? data.normalizeDisease(r.cancerType)
        : normalizeText(r.cancerType);
      return normRow === normTarget;
    });
    if (exact) return exact;
    if (typeof data.matchDisease === "function") {
      return rows.find((r) => data.matchDisease(r.cancerType, focusDisease)) || null;
    }
    return null;
  }

  function extractFocusReferenceKeys(focusDisease) {
    const norm = normalizeText(focusDisease);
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
      const normCit = normalizeText(ref.citation);
      if (keys.some((k) => normCit.includes(k))) {
        matchingNumbers.add(ref.number);
      }
    }
    return matchingNumbers;
  }

  function computeEvidenceState(data, focusDisease) {
    const allModels = data.audit?.models || [];
    const matchedModels = allModels.filter((m) => data.matchDisease(m.disease, focusDisease));
    const metRow = findBestDiseaseRow(data.metastasis?.rows || [], focusDisease, data);
    const scrRow = findBestDiseaseRow(data.screening?.rows || [], focusDisease, data);
    const drugs = data.screening?.drugs || [];

    const topDrugs = scrRow
      ? drugs
          .map((drug, idx) => ({
            drug,
            score: Array.isArray(scrRow.values) ? scrRow.values[idx] : scrRow.scores?.[drug],
          }))
          .filter((d) => d.score !== null && d.score !== undefined && Number.isFinite(Number(d.score)))
          .map((d) => ({drug: d.drug, score: Number(d.score)}))
          .sort((a, b) => a.score - b.score || a.drug.localeCompare(b.drug))
          .slice(0, 6)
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
    const allRefs = data.references?.rows || [];
    const matchingRefNumbers = matchReferenceRows(allRefs, focusDisease);

    return {
      focusDisease,
      allModels,
      matchedModels,
      unknownAvailCohort: allModels.filter((m) => m.availability === "unknown").length,
      unknownAvailMatched: matchedModels.filter((m) => m.availability === "unknown").length,
      listedMatched: matchedModels.filter((m) => m.availability === "listed"),
      metRow,
      scrRow,
      topDrugs,
      culture,
      culturePct,
      allRefs,
      matchingRefNumbers,
      studyUrl: data.audit?.sources?.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/",
    };
  }

  function renderRepositoryCell(m, ui) {
    const {el, badge, link} = ui;
    if (m.availability === "listed") {
      return el("div", {className: "cme-p2-repo-cell"},
        badge("Catalog Listed", "verified"),
        " ",
        m.repositoryUrl ? link(m.repository || "Repository", m.repositoryUrl) : (m.repository || "Listed"),
        m.repositoryChecked ? el("span", {className: "cme-p2-muted"}, ` (checked ${m.repositoryChecked}; confirm live stock)`) : null
      );
    }
    return el("div", {className: "cme-p2-repo-cell"},
      badge("Not Checked", "unknown"),
      " ",
      el("span", null, "Repository stock not yet checked")
    );
  }

  function renderMeasuredLayered(ev, ui) {
    const {el, badge, link, formatNum} = ui;
    const wrap = el("div", {className: "cme-p2-tier-body"});

    // Part A: PedDep models
    const modelsBlock = el("div", {className: "cme-p2-subblock"},
      el("h4", {className: "cme-p2-subhead"}, `PedDep 2021 Lab Cell Lines (${ev.matchedModels.length} matching "${ev.focusDisease}")`)
    );

    if (ev.matchedModels.length > 0) {
      const list = el("div", {className: "cme-p2-model-grid"});
      for (const m of ev.matchedModels) {
        const releaseLabel = m.mapped ? `${m.annotationRelease} (mapped)` : `${m.annotationRelease} (archival, unmapped)`;
        list.appendChild(el("article", {className: "cme-p2-model-card"},
          el("div", {className: "cme-p2-model-head"},
            el("strong", null, m.name),
            el("code", {className: "cme-p2-code"}, m.id),
            badge(`CRISPR: ${m.screening}`, "verified")
          ),
          el("dl", {className: "cme-p2-dl"},
            el("div", {className: "cme-p2-dl-row"}, el("dt", null, "Lineage / Disease"), el("dd", null, `${m.lineage} · ${m.disease}`)),
            el("div", {className: "cme-p2-dl-row"}, el("dt", null, "Annotation Release"), el("dd", null, releaseLabel)),
            el("div", {className: "cme-p2-dl-row"}, el("dt", null, "Repository Listing"), el("dd", null, renderRepositoryCell(m, ui))),
            el("div", {className: "cme-p2-dl-row"}, el("dt", null, "Study Source"), el("dd", null, link("Dharia et al. 2021 (PMC8049517)", m.studyUrl || ev.studyUrl)))
          )
        ));
      }
      modelsBlock.appendChild(list);
    } else {
      modelsBlock.appendChild(el("p", {className: "cme-p2-empty-note"},
        `No cell lines matching "${ev.focusDisease}" appear in the 82-model PedDep 2021 pediatric CRISPR cohort. `,
        link("Read Dharia et al. 2021 (PMC8049517)", ev.studyUrl)
      ));
    }

    // Part B: MetMap 500
    const metBlock = el("div", {className: "cme-p2-subblock"},
      el("h4", {className: "cme-p2-subhead"}, "MetMap 500 Mouse Organ-Spread Observations")
    );

    if (ev.metRow) {
      metBlock.appendChild(el("p", {className: "cme-p2-tier-note"},
        `Observed in ${ev.metRow.nLines} barcoded "${ev.metRow.cancerType}" cell lines injected in mice. Higher % of lines and log₁₀ potential closer to 0 indicate stronger mouse organ colonization (more negative values indicate weaker spread).`
      ));
      const organGrid = el("div", {className: "cme-p2-organ-grid"});
      for (const {key, label} of ORGAN_LABELS) {
        const pot = ev.metRow.potentials[key];
        const pct = ev.metRow.pctMet[key];
        const clampedPct = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
        organGrid.appendChild(el("div", {className: "cme-p2-organ-tile"},
          el("div", {className: "cme-p2-organ-head"},
            el("strong", null, label),
            el("span", {className: "cme-p2-organ-pct"}, `${clampedPct}% above −2`)
          ),
          el("div", {className: "cme-p2-bar-track", role: "presentation"},
            el("div", {className: "cme-p2-bar-fill cme-p2-bar-measured", style: {width: `${clampedPct}%`}})
          ),
          el("span", {className: "cme-p2-organ-pot"}, `Mean log₁₀ potential: ${formatNum(pot, 2)}`)
        ));
      }
      metBlock.appendChild(organGrid);
    } else {
      metBlock.appendChild(el("p", {className: "cme-p2-empty-note"},
        `No matching MetMap 500 mouse organ-spread row was found for "${ev.focusDisease}". MetMap covers 26 cancer types with at least 5 cell lines each.`
      ));
    }

    wrap.append(modelsBlock, metBlock);
    return wrap;
  }

  function renderMeasuredLedger(ev, ui) {
    const {el, badge, link, formatNum} = ui;
    const wrap = el("div", {className: "cme-p2-tier-body"});

    if (ev.matchedModels.length > 0) {
      const tbody = el("tbody");
      for (const m of ev.matchedModels) {
        tbody.appendChild(el("tr", null,
          el("th", {scope: "row"}, `${m.name} (${m.id})`),
          el("td", null, `${m.lineage} · ${m.disease}`),
          el("td", null, m.mapped ? `${m.annotationRelease} (mapped)` : `${m.annotationRelease} (archival)`),
          el("td", null, badge(`CRISPR: ${m.screening}`, "verified")),
          el("td", null, renderRepositoryCell(m, ui)),
          el("td", null, link("PMC8049517", m.studyUrl || ev.studyUrl))
        ));
      }
      wrap.appendChild(el("div", {className: "cme-p2-table-wrap"},
        el("table", {className: "cme-p2-ledger-table"},
          el("caption", {className: "cme-p2-table-caption"}, `PedDep 2021 measured CRISPR cohort (${ev.matchedModels.length} matching lines)`),
          el("thead", null, el("tr", null,
            el("th", {scope: "col"}, "Model (DepMap ID)"),
            el("th", {scope: "col"}, "Lineage & Diagnosis"),
            el("th", {scope: "col"}, "Release"),
            el("th", {scope: "col"}, "CRISPR Screen"),
            el("th", {scope: "col"}, "Repository Listing"),
            el("th", {scope: "col"}, "Source")
          )),
          tbody
        )
      ));
    } else {
      wrap.appendChild(el("p", {className: "cme-p2-empty-note"},
        `0 matching PedDep 2021 cell lines for "${ev.focusDisease}". `,
        link("Dharia et al. 2021 (PMC8049517)", ev.studyUrl)
      ));
    }

    if (ev.metRow) {
      const metBody = el("tbody");
      for (const {key, label} of ORGAN_LABELS) {
        metBody.appendChild(el("tr", null,
          el("th", {scope: "row"}, label),
          el("td", null, formatNum(ev.metRow.potentials[key], 2)),
          el("td", null, `${ev.metRow.pctMet[key]}%`),
          el("td", null, String(ev.metRow.nLines))
        ));
      }
      wrap.appendChild(el("div", {className: "cme-p2-table-wrap"},
        el("table", {className: "cme-p2-ledger-table"},
          el("caption", {className: "cme-p2-table-caption"}, `MetMap 500 mouse organ-spread ledger (${ev.metRow.cancerType} · higher % and potential closer to 0 = stronger mouse colonization)`),
          el("thead", null, el("tr", null,
            el("th", {scope: "col"}, "Target Organ"),
            el("th", {scope: "col"}, "Mean log₁₀ Potential"),
            el("th", {scope: "col"}, "% Lines > −2"),
            el("th", {scope: "col"}, "Lines Tested")
          )),
          metBody
        )
      ));
    } else {
      wrap.appendChild(el("p", {className: "cme-p2-empty-note"}, `No MetMap 500 ledger row for "${ev.focusDisease}".`));
    }

    return wrap;
  }

  function renderPredictedSection(ev, isLedger, ui) {
    const {el, badge, formatNum} = ui;
    const body = el("div", {className: "cme-p2-tier-body"});

    body.appendChild(el("p", {className: "cme-p2-scale-note"}, NEGATIVE_Z_NOTE));

    if (!ev.scrRow || !ev.topDrugs.length) {
      body.appendChild(el("p", {className: "cme-p2-empty-note"},
        `No matching cancer-type row exists for "${ev.focusDisease}" in the 24-cancer × 25-drug GDSC2 virtual screening dataset.`
      ));
      return body;
    }

    body.appendChild(el("p", {className: "cme-p2-tier-note"},
      `Matched GDSC2 cancer group: "${ev.scrRow.cancerType}". Showing the top ${ev.topDrugs.length} compounds ranked from lowest (most negative) to highest predicted mean z-score.`
    ));

    if (isLedger) {
      const tbody = el("tbody");
      ev.topDrugs.forEach((item, idx) => {
        tbody.appendChild(el("tr", null,
          el("th", {scope: "row"}, `#${idx + 1}`),
          el("td", null, item.drug),
          el("td", null, formatNum(item.score, 2)),
          el("td", null, ev.scrRow.cancerType),
          el("td", null, badge("Predicted (not clinical)", "predicted"))
        ));
      });
      body.appendChild(el("div", {className: "cme-p2-table-wrap"},
        el("table", {className: "cme-p2-ledger-table"},
          el("caption", {className: "cme-p2-table-caption"}, `GDSC2 v8.5 top ${ev.topDrugs.length} lowest predicted z-scores`),
          el("thead", null, el("tr", null,
            el("th", {scope: "col"}, "Rank"),
            el("th", {scope: "col"}, "Compound"),
            el("th", {scope: "col"}, "Predicted Mean z-score"),
            el("th", {scope: "col"}, "Matched Row"),
            el("th", {scope: "col"}, "Evidence Status")
          )),
          tbody
        )
      ));
    } else {
      const maxNeg = Math.max(1, ...ev.topDrugs.map((d) => (d.score < 0 ? Math.abs(d.score) : 0)));
      const list = el("div", {className: "cme-p2-drug-grid"});
      ev.topDrugs.forEach((item, idx) => {
        const strengthPct = item.score < 0
          ? Math.min(100, Math.max(8, Math.round((Math.abs(item.score) / maxNeg) * 100)))
          : 4;
        const signalLabel = item.score <= -1.0
          ? "Strong predicted dish signal"
          : item.score < 0
            ? "Moderate / mild predicted signal"
            : "No negative sensitivity signal";
        list.appendChild(el("div", {className: "cme-p2-drug-card"},
          el("div", {className: "cme-p2-drug-head"},
            el("span", {className: "cme-p2-drug-rank"}, `#${idx + 1}`),
            el("strong", null, item.drug),
            el("code", {className: "cme-p2-code"}, `z = ${formatNum(item.score, 2)}`)
          ),
          el("div", {className: "cme-p2-bar-track", role: "presentation"},
            el("div", {className: "cme-p2-bar-fill cme-p2-bar-predicted", style: {width: `${strengthPct}%`}})
          ),
          el("span", {className: "cme-p2-drug-meta"}, `${signalLabel} · dish-assay computer prediction`)
        ));
      });
      body.appendChild(list);
    }

    return body;
  }

  function renderUnknownSection(ev, isLedger, ui) {
    const {el, badge} = ui;
    const gaps = [
      {
        topic: "Repository stock & ordering checks",
        status: ev.matchedModels.length > 0
          ? `${ev.unknownAvailMatched} / ${ev.matchedModels.length} matched unchecked (${ev.unknownAvailCohort} / ${ev.allModels.length} cohort-wide)`
          : `${ev.unknownAvailCohort} / ${ev.allModels.length} PedDep models unchecked`,
        detail: ev.listedMatched.length > 0
          ? `${ev.unknownAvailMatched} of ${ev.matchedModels.length} matched models have availability "unknown". Even ${ev.listedMatched.map((m) => `${m.name} (${m.repository}, checked ${m.repositoryChecked})`).join(", ")} requires live stock and shipping verification before ordering.`
          : `Across all 82 PedDep models, 81 have availability "unknown" and only TC-71 (ACH-000424) has a catalog listing (DSMZ ACC 516), which still needs live stock confirmation.`,
      },
      {
        topic: "Per-model growth & expansion dates",
        status: `${ev.allModels.length} / ${ev.allModels.length} models growth: "unknown"`,
        detail: `Every PedDep cell line has growth: "unknown" at the individual-model level. The verified direct-patient catalog (snapshot ${ev.culture.snapshot}) reports an aggregate ${ev.culture.complete}/${ev.culture.known} (${ev.culturePct}%) completion rate across ${ev.culture.records} records (${ev.culture.uniqueModels} unique model IDs, ${ev.culture.unresolved} unresolved), with no per-model links to study lines.`,
      },
      {
        topic: "Patient clinical response, dosing & toxicity",
        status: "Not tested in humans here",
        detail: "Lab CRISPR dependencies, mouse organ colonization, and GDSC2 dish-assay predictions do not measure safe human dosing, drug metabolism, immune interactions, or real-world clinical benefit in patients.",
      },
    ];

    if (isLedger) {
      const tbody = el("tbody");
      for (const g of gaps) {
        tbody.appendChild(el("tr", null,
          el("th", {scope: "row"}, g.topic),
          el("td", null, badge(g.status, "unknown")),
          el("td", null, g.detail)
        ));
      }
      return el("div", {className: "cme-p2-tier-body"},
        el("div", {className: "cme-p2-table-wrap"},
          el("table", {className: "cme-p2-ledger-table"},
            el("caption", {className: "cme-p2-table-caption"}, "Known evidence boundaries and unverified items"),
            el("thead", null, el("tr", null,
              el("th", {scope: "col"}, "Evidence Gap"),
              el("th", {scope: "col"}, "Observed Status"),
              el("th", {scope: "col"}, "Why This Matters")
            )),
            tbody
          )
        )
      );
    }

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

  function renderReferencesDetails(ev, ui) {
    const {el, badge, link} = ui;
    const matchingRefs = ev.allRefs.filter((r) => ev.matchingRefNumbers.has(r.number));

    const matchingList = matchingRefs.length
      ? el("div", {className: "cme-p2-ref-matches"},
          el("h4", {className: "cme-p2-subhead"}, `Highlighted citations matching "${ev.focusDisease}" (${matchingRefs.length})`),
          el("ul", {className: "cme-p2-ref-list"},
            ...matchingRefs.map((ref) =>
              el("li", {className: "cme-p2-ref-item is-match"},
                el("span", {className: "cme-p2-ref-meta"},
                  el("strong", null, `#${ref.number}`),
                  ` · PMC ${ref.pmc} `,
                  badge("Matches focus", "info")
                ),
                " ",
                el("span", null, ref.citation),
                " ",
                ref.url ? link("DOI ↗", ref.url) : null
              )
            )
          )
        )
      : el("p", {className: "cme-p2-empty-note"},
          `No individual citation titles in the 77-reference PedDep bibliography matched specific keywords for "${ev.focusDisease}". Browse the complete study reference list below.`
        );

    const allList = el("ol", {className: "cme-p2-ref-list cme-p2-ref-all"},
      ...ev.allRefs.map((ref) => {
        const isMatch = ev.matchingRefNumbers.has(ref.number);
        return el("li", {
          className: `cme-p2-ref-item${isMatch ? " is-match" : ""}`,
          value: ref.number,
        },
        el("span", {className: "cme-p2-ref-meta"},
          `PMC ${ref.pmc}`,
          isMatch ? [" ", badge("Matches focus", "info")] : null
        ),
        " ",
        el("span", null, ref.citation),
        " ",
        ref.url ? link("DOI ↗", ref.url) : null);
      })
    );

    return el("details", {className: "cme-p2-refs-details"},
      el("summary", {className: "cme-p2-refs-summary"},
        `Dharia et al. 2021 References (${matchingRefs.length} matching "${ev.focusDisease}" · ${ev.allRefs.length} complete study references)`
      ),
      el("div", {className: "cme-p2-refs-body"},
        matchingList,
        el("h4", {className: "cme-p2-subhead"}, `Complete Dharia et al. 2021 Bibliography (${ev.allRefs.length} references)`),
        allList
      )
    );
  }

  CME.registerFeature({
    id: "p2-evidence-explainer",
    prototype: "p2_rare_cancer_navigator",
    title: "Measured vs. Predicted Evidence Explorer",
    slot: "primary",
    category: "Patient & Family",
    variants: [
      {id: "layered-cards", label: "Layered Plain-Language Cards"},
      {id: "evidence-ledger", label: "Source-Separated Ledger"},
    ],
    defaultVariant: "layered-cards",

    mount(container, ctx) {
      const root = ctx.ui.el("div", {className: "cme-p2-explainer-root"});
      container.replaceChildren(root);

      const render = (nextCtx) => {
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";
        const focusDisease = data.resolveFocusDisease(rawSelected);
        const ev = computeEvidenceState(data, focusDisease);
        const isLedger = nextCtx.variant === "evidence-ledger";
        const {el, badge} = nextCtx.ui;

        const secMeasured = el("section", {
          className: "cme-p2-tier cme-p2-tier-measured",
          dataset: {evidenceTier: "measured"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            badge("Lab-Measured Evidence", "verified"),
            el("h3", {className: "cme-p2-tier-title"}, "What researchers measured in the lab")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            `Direct laboratory measurements in PedDep 2021 CRISPR cell lines and MetMap 500 mouse organ-spread experiments for ${focusDisease}.`
          )
        ),
        isLedger ? renderMeasuredLedger(ev, nextCtx.ui) : renderMeasuredLayered(ev, nextCtx.ui));

        const secPredicted = el("section", {
          className: "cme-p2-tier cme-p2-tier-predicted",
          dataset: {evidenceTier: "predicted"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            badge("Computer-Predicted Signal", "predicted"),
            el("h3", {className: "cme-p2-tier-title"}, "What computers predicted in cell lines")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            `Statistical compound sensitivity estimates from GDSC2 release 8.5 for ${focusDisease}.`
          )
        ),
        renderPredictedSection(ev, isLedger, nextCtx.ui));

        const secUnknown = el("section", {
          className: "cme-p2-tier cme-p2-tier-unknown",
          dataset: {evidenceTier: "unknown"},
        },
        el("header", {className: "cme-p2-tier-head"},
          el("div", {className: "cme-p2-tier-title-wrap"},
            badge("Still Unknown / Unverified", "unknown"),
            el("h3", {className: "cme-p2-tier-title"}, "What is still unknown")
          ),
          el("p", {className: "cme-p2-tier-subtitle"},
            "Important gaps where lab records are unchecked, unlinked to specific models, or cannot replace clinical trials."
          )
        ),
        renderUnknownSection(ev, isLedger, nextCtx.ui));

        root.replaceChildren(
          secMeasured,
          secPredicted,
          secUnknown,
          renderReferencesDetails(ev, nextCtx.ui)
        );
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
      if (!data || !Array.isArray(data.audit?.models) || !Array.isArray(data.metastasis?.rows) || !Array.isArray(data.screening?.rows)) {
        return {ok: false, reason: "Missing required datasets in ctx.data."};
      }
      const refs = data.references?.rows;
      if (!Array.isArray(refs) || refs.length !== 77) {
        return {ok: false, reason: `Expected 77 references in ctx.data.references.rows, got ${refs ? refs.length : 0}.`};
      }
      if (ctx.host) {
        for (const tier of ["measured", "predicted", "unknown"]) {
          if (!ctx.host.querySelector(`[data-evidence-tier="${tier}"]`)) {
            return {ok: false, reason: `Missing evidence tier section '${tier}'.`};
          }
        }
        for (const tone of ["verified", "predicted", "unknown"]) {
          if (!ctx.host.querySelector(`.cme-badge[data-tone="${tone}"]`)) {
            return {ok: false, reason: `Missing badge tone '${tone}'.`};
          }
        }
        const text = ctx.host.textContent || "";
        if (!text.includes("Negative z means stronger cell-killing signal")) {
          return {ok: false, reason: "Missing negative-z explanation text."};
        }
        const refItems = ctx.host.querySelectorAll(".cme-p2-ref-all > li");
        if (refItems.length !== 77) {
          return {ok: false, reason: `Expected 77 rendered study references, found ${refItems.length}.`};
        }
      }
      return {ok: true};
    },
  });
})();
