(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-oncologist-brief.");
  }

  const ORGAN_ORDER = [
    {key: "brain", label: "Brain"},
    {key: "lung", label: "Lung"},
    {key: "liver", label: "Liver"},
    {key: "bone", label: "Bone"},
    {key: "kidney", label: "Kidney"},
    {key: "all5", label: "All 5 organs"},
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

  function matchReferenceRows(refs, focusDisease) {
    const norm = normalizeText(focusDisease);
    const tokens = norm.split(/\s+/).filter(Boolean);
    const keys = [];
    for (const tok of tokens) {
      if (tok.length >= 4 && !GENERIC_REF_TOKENS.has(tok)) {
        keys.push(tok === "ewings" ? "ewing" : tok);
      }
    }
    if (norm.includes("ewing")) keys.push("ewing");
    if (norm.includes("renal") || norm.includes("kidney")) keys.push("renal", "kidney");
    if (norm.includes("glioma") || norm.includes("glioblastoma")) keys.push("glioma", "glioblastoma");
    if (norm.includes("leukemia")) keys.push("leukemia", "leukaemia");
    const uniqueKeys = Array.from(new Set(keys));
    if (!uniqueKeys.length) return [];
    return refs.filter((r) => {
      const nc = normalizeText(r.citation);
      return uniqueKeys.some((k) => nc.includes(k));
    });
  }

  function formatNumFallback(ui, val, decimals = 2) {
    if (ui && typeof ui.formatNum === "function") return ui.formatNum(val, decimals);
    const n = Number(val);
    if (!Number.isFinite(n)) return "—";
    const s = n.toFixed(decimals);
    return s.startsWith("-") ? "−" + s.slice(1) : s;
  }

  function buildEvidenceSnapshot(data, focusDisease) {
    const allModels = data.audit?.models || [];
    const matchedPeddep = allModels.filter((m) => data.matchDisease(m.disease, focusDisease));
    const mappedPeddep = matchedPeddep.filter((m) => m.mapped);
    const archivalPeddep = matchedPeddep.filter((m) => !m.mapped);
    const listedModels = matchedPeddep.filter((m) => m.availability === "listed");
    const unknownAvailCount = matchedPeddep.filter((m) => m.availability === "unknown").length;

    const matchedMet = findBestDiseaseRow(data.metastasis?.rows || [], focusDisease, data);
    const matchedScreening = findBestDiseaseRow(data.screening?.rows || [], focusDisease, data);
    const drugs = data.screening?.drugs || [];
    const topDrugs = matchedScreening
      ? drugs
          .map((drug, idx) => ({
            drug,
            score: Array.isArray(matchedScreening.values)
              ? matchedScreening.values[idx]
              : matchedScreening.scores?.[drug],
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
    const matchingRefs = matchReferenceRows(data.references?.rows || [], focusDisease);
    const sources = data.audit?.sources || {};

    return {
      focusDisease,
      allModels,
      matchedPeddep,
      mappedPeddep,
      archivalPeddep,
      listedModels,
      unknownAvailCount,
      matchedMet,
      matchedScreening,
      topDrugs,
      culture,
      culturePct,
      matchingRefs,
      sources,
    };
  }

  function buildTailoredQuestions(snap, ui) {
    const questions = [];
    const {focusDisease, matchedPeddep, listedModels, unknownAvailCount, matchedMet, matchedScreening, topDrugs} = snap;

    if (matchedPeddep.length > 0) {
      const listedNote = listedModels.length
        ? ` (including ${listedModels.map((m) => `${m.name} at ${m.repository}`).join(", ")})`
        : "";
      questions.push({
        id: "q-peddep-relevance",
        defaultChecked: true,
        text: `Published PedDep research (Dharia et al. 2021) includes ${matchedPeddep.length} pediatric cell line model(s) for ${focusDisease}${listedNote}. How closely does my tumor's subtype or molecular profile match these laboratory models?`,
      });
    } else {
      questions.push({
        id: "q-peddep-gap",
        defaultChecked: true,
        text: `There are 0 cell lines for ${focusDisease} in the 82-model PedDep 2021 pediatric CRISPR dataset. Are there newer disease-specific registries, patient-derived models, or molecular studies relevant to our subtype?`,
      });
    }

    if (matchedMet) {
      const singleOrgans = ORGAN_ORDER.filter((o) => o.key !== "all5");
      const topOrgan = singleOrgans
        .map((o) => ({label: o.label.toLowerCase(), pct: matchedMet.pctMet[o.key], pot: matchedMet.potentials[o.key]}))
        .sort((a, b) => b.pct - a.pct || b.pot - a.pot)[0];
      questions.push({
        id: "q-metmap-monitoring",
        defaultChecked: true,
        text: `In MetMap 500 mouse studies (${matchedMet.cancerType}, ${matchedMet.nLines} barcoded lines), organ colonization was most frequent in ${topOrgan.label} (${topOrgan.pct}% of lines above −2). Which scans or organ-specific monitoring are most important in my clinical staging?`,
      });
    } else {
      questions.push({
        id: "q-metmap-gap",
        defaultChecked: false,
        text: `No MetMap 500 mouse organ-spread dataset matched ${focusDisease}. Which sites of spread are most important to monitor during staging and follow-up?`,
      });
    }

    if (matchedScreening && topDrugs.length > 0) {
      const drugList = topDrugs
        .slice(0, 3)
        .map((d) => `${d.drug} (z = ${formatNumFallback(ui, d.score, 2)})`)
        .join(", ");
      questions.push({
        id: "q-gdsc2-signals",
        defaultChecked: true,
        text: `In GDSC2 dish-assay computer predictions (${matchedScreening.cancerType}), compounds including ${drugList} had the lowest negative z-scores. Are any pathways or drug classes related to those signals being evaluated in human clinical trials, and what limits translation from cell lines?`,
      });
    } else {
      questions.push({
        id: "q-gdsc2-gap",
        defaultChecked: false,
        text: `No GDSC2 computational drug-screening row exists for ${focusDisease}. Would tumor genomic or fusion profiling help identify targeted therapies or clinical trials?`,
      });
    }

    questions.push({
      id: "q-clinical-evidence",
      defaultChecked: true,
      text: `Lab cell lines and computer models cannot measure human dosing, toxicity, or immune response. What standard-of-care treatments and clinical trials have clinical outcome data in patients with ${focusDisease}?`,
    });

    questions.push({
      id: "q-growth-stock-gaps",
      defaultChecked: false,
      text: matchedPeddep.length > 0
        ? `${unknownAvailCount} of ${matchedPeddep.length} matched PedDep models lack verified repository stock checks, and all lack per-model growth dates. If tumor banking or patient-derived modeling is discussed, what realistic timeline and success rate should we expect?`
        : `81 of 82 PedDep models lack verified repository stock checks and per-model growth dates are unlinked to individual lines. If tumor biobanking is considered, what should we expect in practice?`,
    });

    return questions;
  }

  function buildBriefText(snap, selectedQuestions, notesText, ui) {
    const {
      focusDisease,
      allModels,
      matchedPeddep,
      mappedPeddep,
      archivalPeddep,
      listedModels,
      unknownAvailCount,
      matchedMet,
      matchedScreening,
      topDrugs,
      culture,
      culturePct,
      matchingRefs,
      sources,
    } = snap;

    const lines = [];
    lines.push(`ONCOLOGIST DISCUSSION BRIEF — ${focusDisease.toUpperCase()}`);
    lines.push("RESEARCH TOOL — NOT MEDICAL ADVICE");
    lines.push(
      "This brief summarizes published preclinical research datasets (Dharia et al. 2021 / PedDep, MetMap 500, GDSC2 v8.5, and verified culture catalog aggregates). It is designed for patient/family preparation with an oncology team and is NOT medical advice or a treatment recommendation."
    );
    lines.push("");
    lines.push("1. PRECLINICAL EVIDENCE SUMMARY");
    lines.push(
      `- PedDep 2021 CRISPR Cell Lines: ${matchedPeddep.length} matching model(s) out of ${allModels.length} total study models (${mappedPeddep.length} mapped to DepMap 26Q1; ${archivalPeddep.length} archival 20Q1).`
    );
    if (matchedPeddep.length > 0) {
      const sampleNames = matchedPeddep.slice(0, 6).map((m) => `${m.name} (${m.id})`).join(", ");
      lines.push(`  Models: ${sampleNames}${matchedPeddep.length > 6 ? `, +${matchedPeddep.length - 6} more` : ""}.`);
      const listedText = listedModels.length
        ? listedModels.map((m) => `${m.name} listed at ${m.repository} (checked ${m.repositoryChecked}; live stock unverified)`).join("; ")
        : "None catalog-listed yet";
      lines.push(`  Repository verification: ${unknownAvailCount}/${matchedPeddep.length} availability "unknown". ${listedText}.`);
    } else {
      lines.push(`  Repository verification: 0 models in PedDep for ${focusDisease} (across full 82-model cohort: 81 unknown, 1 listed: TC-71 at DSMZ ACC 516).`);
    }

    if (matchedMet) {
      const organStr = ORGAN_ORDER
        .map((o) => `${o.label}: ${formatNumFallback(ui, matchedMet.potentials[o.key], 2)} (${matchedMet.pctMet[o.key]}% > −2)`)
        .join(" | ");
      lines.push(`- MetMap 500 Mouse Organ Spread (${matchedMet.cancerType}, ${matchedMet.nLines} barcoded cell lines):`);
      lines.push(`  ${organStr}`);
      lines.push("  Note: Higher % of lines and log10 potential closer to 0 indicate stronger mouse organ colonization.");
    } else {
      lines.push(`- MetMap 500 Mouse Organ Spread: No matching cancer-type row found for ${focusDisease}.`);
    }

    if (matchedScreening && topDrugs.length > 0) {
      const drugStr = topDrugs
        .map((d, idx) => `#${idx + 1} ${d.drug} (z = ${formatNumFallback(ui, d.score, 2)})`)
        .join(", ");
      lines.push(`- GDSC2 Virtual Drug Screening (${matchedScreening.cancerType}, top ${topDrugs.length} lowest z-scores):`);
      lines.push(`  ${drugStr}`);
      lines.push("  Note: Negative z means stronger cell-killing signal in dish assays — computer prediction from GDSC2, not a clinical recommendation.");
    } else {
      lines.push(`- GDSC2 Virtual Drug Screening: No matching cancer-type row found for ${focusDisease}.`);
    }

    lines.push("- What Is Still Unknown:");
    lines.push(`  * Per-model growth dates are "unknown" for all ${allModels.length}/${allModels.length} PedDep models; catalog aggregate ${culture.complete}/${culture.known} (${culturePct}%) across ${culture.records} records (snapshot ${culture.snapshot}) has no per-model links.`);
    lines.push("  * Patient clinical responses, safe human dosing, toxicity, and immune effects cannot be determined from these datasets.");
    lines.push("");

    lines.push("2. QUESTIONS FOR YOUR ONCOLOGIST");
    if (selectedQuestions.length > 0) {
      selectedQuestions.forEach((q, idx) => {
        lines.push(`${idx + 1}. ${q.text}`);
      });
    } else {
      lines.push("(No checklist questions selected.)");
    }
    lines.push("");

    lines.push("3. PERSONAL NOTES & OBSERVATIONS");
    lines.push(notesText && notesText.trim() ? notesText.trim() : "(No custom notes added.)");
    lines.push("");

    lines.push("4. CITATIONS, DOIs & PRIMARY SOURCES");
    lines.push(`- Primary PedDep Study: Dharia et al. (2021), Nature Genetics — ${sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/"}`);
    if (matchingRefs.length > 0) {
      lines.push(`- Matching PedDep References (${matchingRefs.length} matching "${focusDisease}"):`);
      for (const ref of matchingRefs) {
        lines.push(`  [#${ref.number} | PMC ${ref.pmc}] ${ref.citation} — ${ref.url}`);
      }
    } else {
      lines.push(`- Matching PedDep References: 0 citation titles matched specific keywords for "${focusDisease}" across the 77-reference bibliography.`);
    }
    for (const key of ["cohort", "embedding", "culture", "repository", "identity"]) {
      const src = sources[key];
      if (src && src.url) {
        lines.push(`- ${src.label}: ${src.url}`);
      }
    }

    return lines.join("\n");
  }

  function slugifyDisease(name) {
    return String(name || "brief")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "brief";
  }

  CME.registerFeature({
    id: "p2-oncologist-brief",
    prototype: "p2_rare_cancer_navigator",
    title: "Oncologist Discussion Brief",
    slot: "secondary",
    category: "Communication",
    variants: [
      {id: "guided-questions", label: "Guided Oncologist Questions"},
      {id: "citation-packet", label: "Citation Discussion Packet"},
    ],
    defaultVariant: "guided-questions",

    mount(container, ctx) {
      let currentCtx = ctx;
      let notesText = "";
      const checkedMap = new Map();
      let statusTimer = null;

      const root = ctx.ui.el("section", {className: "cme-p2-brief-root"});
      const disclaimerEl = ctx.ui.el("div", {
        className: "cme-p2-disclaimer cme-evidence-notice",
        role: "note",
        dataset: {patientDisclaimer: "true"},
      },
      ctx.ui.badge("Research tool — not medical advice", "warning"),
      ctx.ui.el("span", null, "Use this checklist and citation summary to prepare questions for your oncology care team."));

      const focusSummaryEl = ctx.ui.el("p", {className: "cme-p2-brief-focus"});
      const countBadgeHost = ctx.ui.el("span", {className: "cme-p2-count-host"});
      const checklistHeader = ctx.ui.el("div", {className: "cme-p2-checklist-head"},
        ctx.ui.el("h3", {className: "cme-p2-subhead"}, "Questions for Your Oncologist"),
        countBadgeHost
      );
      const checklistEl = ctx.ui.el("div", {className: "cme-p2-checklist"});

      const notesId = ctx.uid("brief-notes");
      const notesLabel = ctx.ui.el("label", {htmlFor: notesId, className: "cme-p2-notes-label"},
        "Your notes, symptoms, or clinic questions to include in the brief"
      );
      const notesTextarea = ctx.ui.el("textarea", {
        id: notesId,
        className: "cme-p2-notes-textarea",
        rows: 4,
        placeholder: "Add pathology details, prior treatments, or personal priorities for your clinic visit…",
      });

      const statusEl = ctx.ui.el("p", {className: "cme-p2-brief-status", role: "status"});
      const packetHost = ctx.ui.el("div", {className: "cme-p2-packet-host"});

      let currentSnap = null;
      let currentQuestions = [];
      let previewPreEl = null;

      const getSelectedQuestions = () =>
        currentQuestions.filter((q) => (checkedMap.has(q.id) ? checkedMap.get(q.id) : q.defaultChecked));

      const refreshPreviewAndCount = () => {
        const selected = getSelectedQuestions();
        countBadgeHost.replaceChildren(
          currentCtx.ui.badge(`${selected.length} of ${currentQuestions.length} selected`, "info")
        );
        if (previewPreEl && currentSnap) {
          previewPreEl.textContent = buildBriefText(currentSnap, selected, notesText, currentCtx.ui);
        }
      };

      const setTransientStatus = (message) => {
        statusEl.textContent = message;
        if (statusTimer) clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
          statusEl.textContent = "";
          statusTimer = null;
        }, 4000);
      };

      notesTextarea.addEventListener("input", (ev) => {
        notesText = ev.target.value;
        refreshPreviewAndCount();
      });

      const downloadBtn = ctx.ui.el("button", {
        type: "button",
        className: "cme-btn cme-btn-primary",
        onClick: () => {
          if (!currentSnap) return;
          const text = buildBriefText(currentSnap, getSelectedQuestions(), notesText, currentCtx.ui);
          const filename = `oncologist-brief-${slugifyDisease(currentSnap.focusDisease)}.txt`;
          const ok = currentCtx.ui.downloadText(filename, text, "text/plain;charset=utf-8");
          setTransientStatus(ok ? `Downloaded ${filename}.` : "Download unavailable in this browser context.");
        },
      }, "Download Discussion Brief (.txt)");

      const copyBtn = ctx.ui.el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: async () => {
          if (!currentSnap) return;
          const text = buildBriefText(currentSnap, getSelectedQuestions(), notesText, currentCtx.ui);
          const ok = await currentCtx.ui.copyText(text);
          setTransientStatus(ok ? "Discussion brief copied to clipboard." : "Clipboard access unavailable; use Download Discussion Brief (.txt).");
        },
      }, "Copy Brief");

      const actionsEl = ctx.ui.el("div", {className: "cme-p2-brief-actions"}, downloadBtn, copyBtn);

      const render = (nextCtx) => {
        currentCtx = nextCtx;
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";
        const focusDisease = data.resolveFocusDisease(rawSelected);
        currentSnap = buildEvidenceSnapshot(data, focusDisease);
        currentQuestions = buildTailoredQuestions(currentSnap, nextCtx.ui);

        for (const q of currentQuestions) {
          if (!checkedMap.has(q.id)) {
            checkedMap.set(q.id, q.defaultChecked);
          }
        }

        focusSummaryEl.textContent =
          `Tailored for ${focusDisease}: ${currentSnap.matchedPeddep.length} PedDep model(s)` +
          ` · ${currentSnap.matchedMet ? `${currentSnap.matchedMet.nLines} MetMap lines` : "no MetMap row"}` +
          ` · ${currentSnap.matchedScreening ? `${currentSnap.topDrugs.length} GDSC2 top drug signals` : "no GDSC2 row"}.`;

        checklistEl.replaceChildren(...currentQuestions.map((q) => {
          const isChecked = checkedMap.has(q.id) ? checkedMap.get(q.id) : q.defaultChecked;
          const cb = nextCtx.ui.el("input", {
            type: "checkbox",
            id: nextCtx.uid(`question-${q.id}`),
            className: "cme-p2-question-checkbox",
            checked: isChecked,
            onChange: (ev) => {
              checkedMap.set(q.id, ev.target.checked);
              refreshPreviewAndCount();
            },
          });
          return nextCtx.ui.el("label", {className: "cme-p2-question-label"},
            cb,
            nextCtx.ui.el("span", {className: "cme-p2-question-text"}, q.text)
          );
        }));

        if (notesTextarea.value !== notesText) {
          notesTextarea.value = notesText;
        }

        const isPacket = nextCtx.variant === "citation-packet";
        const {el, link, badge} = nextCtx.ui;

        const refsList = currentSnap.matchingRefs.length
          ? el("ul", {className: "cme-p2-packet-refs"},
              ...currentSnap.matchingRefs.map((ref) =>
                el("li", null,
                  el("strong", null, `#${ref.number} (PMC ${ref.pmc})`),
                  ": ",
                  ref.citation,
                  " ",
                  ref.url ? link("DOI ↗", ref.url) : null
                )
              )
            )
          : el("p", {className: "cme-p2-empty-note"},
              `No individual reference titles in Dharia et al. 2021 matched "${focusDisease}". Primary study and catalog source links are included below.`
            );

        const sourceLinks = el("ul", {className: "cme-p2-packet-sources"},
          ...["study", "cohort", "embedding", "culture", "repository", "identity"]
            .map((k) => currentSnap.sources[k])
            .filter((s) => s && s.url)
            .map((s) => el("li", null, link(s.label, s.url)))
        );

        previewPreEl = el("pre", {className: "cme-p2-brief-preview"});
        const packetContent = el("div", {className: "cme-p2-packet-content"},
          el("div", {className: "cme-p2-packet-block"},
            el("div", {className: "cme-p2-packet-head"},
              el("h4", {className: "cme-p2-subhead"}, `Citations & Source Links for ${focusDisease}`),
              badge(`${currentSnap.matchingRefs.length} disease match${currentSnap.matchingRefs.length === 1 ? "" : "es"}`, currentSnap.matchingRefs.length ? "verified" : "info")
            ),
            refsList,
            el("h5", {className: "cme-p2-subhead-sm"}, "Primary Datasets & Catalog Sources"),
            sourceLinks
          ),
          el("div", {className: "cme-p2-packet-block"},
            el("h4", {className: "cme-p2-subhead"}, "Brief Preview (.txt export)"),
            previewPreEl
          )
        );

        if (isPacket) {
          packetHost.replaceChildren(packetContent);
        } else {
          packetHost.replaceChildren(
            el("details", {className: "cme-p2-packet-details"},
              el("summary", {className: "cme-p2-packet-summary"},
                `Preview Brief Text & Matching Citations (${currentSnap.matchingRefs.length} matching DOIs)`
              ),
              packetContent
            )
          );
        }

        refreshPreviewAndCount();
      };

      root.append(
        disclaimerEl,
        focusSummaryEl,
        checklistHeader,
        checklistEl,
        ctx.ui.el("div", {className: "cme-p2-notes-group"}, notesLabel, notesTextarea),
        actionsEl,
        statusEl,
        packetHost
      );
      container.replaceChildren(root);

      render(ctx);

      return {
        update(nextCtx) {
          render(nextCtx);
        },
        unmount() {
          if (statusTimer) {
            clearTimeout(statusTimer);
            statusTimer = null;
          }
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const data = ctx?.data;
      if (!data || !Array.isArray(data.audit?.models) || !Array.isArray(data.screening?.rows) || !Array.isArray(data.metastasis?.rows)) {
        return {ok: false, reason: "Missing required datasets in ctx.data."};
      }
      if (!Array.isArray(data.references?.rows) || typeof data.resolveFocusDisease !== "function") {
        return {ok: false, reason: "Missing references.rows or resolveFocusDisease in ctx.data."};
      }

      const rawSelected = (ctx.state && typeof ctx.state.get === "function"
        ? ctx.state.get().selectedDisease
        : "") || "";
      const focusDisease = data.resolveFocusDisease(rawSelected);
      const snap = buildEvidenceSnapshot(data, focusDisease);
      const questions = buildTailoredQuestions(snap, CME.ui);
      const sampleBrief = buildBriefText(
        snap,
        questions.filter((q) => q.defaultChecked),
        "",
        CME.ui
      );

      if (!sampleBrief || !sampleBrief.trim()) {
        return {ok: false, reason: "Generated discussion brief text is empty."};
      }
      if (!/not medical advice/i.test(sampleBrief)) {
        return {ok: false, reason: "Generated discussion brief must explicitly state 'not medical advice'."};
      }

      if (ctx.host) {
        if (!ctx.host.querySelector('[data-patient-disclaimer="true"]')) {
          return {ok: false, reason: "Missing [data-patient-disclaimer='true'] banner."};
        }
        const checkboxes = ctx.host.querySelectorAll('input[type="checkbox"]');
        if (!checkboxes.length) {
          return {ok: false, reason: "Missing interactive question checkboxes."};
        }
        const textarea = ctx.host.querySelector("textarea");
        if (!textarea || !textarea.id || !ctx.host.querySelector(`label[for="${textarea.id}"]`)) {
          return {ok: false, reason: "Missing notes textarea or matching <label for=...>."};
        }
        const buttons = Array.from(ctx.host.querySelectorAll("button"));
        if (!buttons.some((b) => /download/i.test(b.textContent || ""))) {
          return {ok: false, reason: "Missing Download Discussion Brief button."};
        }
      }
      return {ok: true};
    },
  });
})();
