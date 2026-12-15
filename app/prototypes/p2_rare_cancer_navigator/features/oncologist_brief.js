(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must be initialized before registering p2-oncologist-brief.");
  }

  // Below this predicted score the drug-response model counts a drug as a predicted hit (docs/SCREENING.md).
  const HIT_THRESHOLD = -1;

  const ORGAN_ORDER = [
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
  // A dataset may file this cancer under a differently spelled or broader group; say so rather than relabel it.
  const groupName = (row, focusDisease) => (nameKey(row.cancerType) === nameKey(focusDisease) ? focusDisease : `"${row.cancerType}"`);

  function joinList(items) {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  function matchReferenceRows(refs, focusDisease) {
    const norm = CME.data.normalizeDisease(focusDisease);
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
      const nc = CME.data.normalizeDisease(r.citation);
      return uniqueKeys.some((k) => nc.includes(k));
    });
  }

  // Plain hyphen-minus so the exported text reads correctly in any editor.
  function plainNum(val, decimals = 2) {
    const n = Number(val);
    return Number.isFinite(n) ? n.toFixed(decimals) : "n/a";
  }

  function buildEvidenceSnapshot(data, focusDisease, isExample) {
    const allModels = data.audit?.models || [];
    const matchedPeddep = allModels.filter((m) => data.matchDisease(m.disease, focusDisease));
    const mappedPeddep = matchedPeddep.filter((m) => m.mapped);
    const archivalPeddep = matchedPeddep.filter((m) => !m.mapped);
    const listedModels = matchedPeddep.filter((m) => m.availability === "listed");
    const unknownAvailCount = matchedPeddep.filter((m) => m.availability === "unknown").length;

    const matchedMet = data.findDiseaseRow(data.metastasis?.rows || [], focusDisease);
    const matchedScreening = data.findDiseaseRow(data.screening?.rows || [], focusDisease);
    const drugs = data.screening?.drugs || [];
    const scoredDrugs = matchedScreening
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
      : [];

    const culture = data.audit?.culture || null;
    const culturePct = culture && culture.known ? ((culture.complete / culture.known) * 100).toFixed(1) : null;
    const allRefs = data.references?.rows || [];

    return {
      focusDisease,
      isExample,
      snapshot: data.audit?.snapshot || "",
      allModels,
      matchedPeddep,
      mappedPeddep,
      archivalPeddep,
      listedModels,
      unknownAvailCount,
      matchedMet,
      metCount: (data.metastasis?.rows || []).length,
      matchedScreening,
      scrCount: (data.screening?.rows || []).length,
      drugCount: drugs.length,
      scoredDrugs,
      topDrugs: scoredDrugs.slice(0, 6),
      hitDrugs: scoredDrugs.filter((d) => d.score < HIT_THRESHOLD),
      culture,
      culturePct,
      refCount: allRefs.length,
      matchingRefs: matchReferenceRows(allRefs, focusDisease),
      sources: data.audit?.sources || {},
    };
  }

  // Organs tied for the highest share of cell lines counted as spreading.
  function topOrgans(matchedMet) {
    const single = ORGAN_ORDER.filter((o) => o.key !== "all5")
      .map((o) => ({label: o.label.toLowerCase(), pct: matchedMet.pctMet[o.key]}));
    const best = Math.max(...single.map((o) => o.pct));
    return {pct: best, labels: single.filter((o) => o.pct === best).map((o) => o.label)};
  }

  function buildTailoredQuestions(snap) {
    const questions = [];
    const {focusDisease, matchedPeddep, allModels, matchedMet, matchedScreening, hitDrugs, scoredDrugs} = snap;

    questions.push({
      id: "q-clinical-evidence",
      defaultChecked: true,
      text: `Laboratory and computer results cannot show how a treatment works in people. Which treatments for ${focusDisease} have been studied in patients, and what did those studies find? Are there clinical trials I should know about?`,
    });

    if (matchedPeddep.length > 0) {
      const n = matchedPeddep.length;
      questions.push({
        id: "q-peddep-relevance",
        defaultChecked: true,
        text: `A 2021 laboratory study (Dharia et al.) tested ${n} ${focusDisease} cell ${plural(n, "line", "lines")}. How similar is my tumor, including its subtype and genetic features, to the cell lines used in research like this?`,
      });
    } else {
      questions.push({
        id: "q-peddep-gap",
        defaultChecked: true,
        text: `The laboratory study in this guide (Dharia et al. 2021, ${allModels.length} childhood-cancer cell lines) did not include ${focusDisease}. Is there other laboratory or clinical research that applies to my specific diagnosis?`,
      });
    }

    if (matchedMet) {
      const top = topOrgans(matchedMet);
      const n = matchedMet.nLines;
      const finding = top.pct > 0
        ? `${groupName(matchedMet, focusDisease)} cell lines were most often counted as spreading to the ${joinList(top.labels)} (${top.pct}% of ${n} cell lines${top.labels.length > 1 ? " each" : ""})`
        : `none of the ${n} ${groupName(matchedMet, focusDisease)} cell lines was counted as spreading to the five organs studied`;
      questions.push({
        id: "q-metmap-monitoring",
        defaultChecked: true,
        text: `In a mouse study (MetMap 500), ${finding}. I understand this describes lab-grown cells in mice, not people. Which parts of the body do you check or monitor for my cancer, and why?`,
      });
    } else {
      questions.push({
        id: "q-metmap-gap",
        defaultChecked: false,
        text: `This guide has no mouse study of how ${focusDisease} cells spread. Which parts of the body do you check or monitor for my cancer, and how often?`,
      });
    }

    if (matchedScreening && hitDrugs.length > 0) {
      const drugList = joinList(hitDrugs.slice(0, 3).map((d) => d.drug));
      questions.push({
        id: "q-gdsc2-signals",
        defaultChecked: true,
        text: `A computer model predicted that ${groupName(matchedScreening, focusDisease)} cell lines may be sensitive to ${drugList} in a lab dish. I understand these are predictions, not treatment recommendations. Are any of these drugs, or drugs that work in a similar way, being studied in clinical trials for my type of cancer?`,
      });
    } else if (matchedScreening && scoredDrugs.length > 0) {
      questions.push({
        id: "q-gdsc2-no-signal",
        defaultChecked: false,
        text: `A computer model in this guide scored ${scoredDrugs.length} drugs for ${groupName(matchedScreening, focusDisease)} cell lines, and none reached its cut-off for a predicted effect. What research or clinical trials are looking for new options for my type of cancer?`,
      });
    } else {
      questions.push({
        id: "q-gdsc2-gap",
        defaultChecked: false,
        text: `This guide has no computer drug predictions for ${focusDisease}. Would testing my tumor’s genes (molecular or genomic profiling) help identify targeted treatments or clinical trials?`,
      });
    }

    questions.push({
      id: "q-growth-stock-gaps",
      defaultChecked: false,
      text: "If storing a sample of my tumor, or growing a laboratory model from it, is an option for me, what would it involve, how long would it take, and how often does it succeed?",
    });

    return questions;
  }

  function buildBriefText(snap, selectedQuestions, notesText) {
    const {
      focusDisease,
      isExample,
      snapshot,
      allModels,
      matchedPeddep,
      mappedPeddep,
      archivalPeddep,
      listedModels,
      unknownAvailCount,
      matchedMet,
      metCount,
      matchedScreening,
      scrCount,
      drugCount,
      scoredDrugs,
      topDrugs,
      hitDrugs,
      culture,
      culturePct,
      refCount,
      matchingRefs,
      sources,
    } = snap;

    let prepared = "";
    try {
      prepared = new Date().toLocaleDateString("en-US", {year: "numeric", month: "long", day: "numeric"});
    } catch {
      prepared = "";
    }

    const lines = [];
    lines.push("DISCUSSION BRIEF FOR MY ONCOLOGIST");
    lines.push(`Cancer type: ${focusDisease}${isExample ? " (EXAMPLE ONLY - no cancer type was chosen)" : ""}`);
    lines.push(`Prepared${prepared ? ` ${prepared}` : ""} with Cancer Model Evaluation${snapshot ? ` (data snapshot ${snapshot})` : ""}`);
    lines.push("");
    lines.push("RESEARCH INFORMATION - NOT MEDICAL ADVICE");
    lines.push(
      "This brief summarizes published laboratory research on cancer cell lines and predictions from a computer model. It was prepared by a patient or family member to support a conversation with an oncology team. It does not diagnose, predict an individual outcome, or recommend any treatment."
    );
    lines.push("");

    lines.push("1. QUESTIONS I WOULD LIKE TO ASK");
    if (selectedQuestions.length > 0) {
      selectedQuestions.forEach((q, idx) => {
        lines.push(`${idx + 1}. ${q.text}`);
      });
    } else {
      lines.push("(No questions selected.)");
    }
    lines.push("");

    lines.push("2. MY NOTES");
    lines.push(notesText && notesText.trim() ? notesText.trim() : "(No notes added.)");
    lines.push("");

    lines.push("3. WHAT THE RESEARCH DATA SHOWS (for reference)");
    lines.push("");
    lines.push("A. Measured in the lab: pediatric CRISPR dependency study (Dharia et al. 2021, \"PedDep\")");
    if (matchedPeddep.length > 0) {
      const n = matchedPeddep.length;
      lines.push(`   ${n} of the study's ${allModels.length} cell lines ${plural(n, "is", "are")} ${focusDisease}. ${mappedPeddep.length} of ${n} ${plural(mappedPeddep.length, "is", "are")} in the DepMap 26Q1 release${archivalPeddep.length ? `; ${archivalPeddep.length} (${archivalPeddep.map((m) => m.name).join(", ")}) ${plural(archivalPeddep.length, "appears", "appear")} only in the study's 20Q1 table` : ""}.`);
      lines.push(`   Cell lines (DepMap ID): ${matchedPeddep.map((m) => `${m.name} (${m.id})`).join(", ")}.`);
      const listedText = listedModels.length
        ? ` ${listedModels.map((m) => `${m.name} is listed at ${m.repository} (checked ${m.repositoryChecked}; current stock not confirmed)`).join("; ")}.`
        : "";
      lines.push(`   Cell bank supply: not checked for ${unknownAvailCount} of ${n}.${listedText}`);
    } else {
      lines.push(`   None of the study's ${allModels.length} cell lines is ${focusDisease}.`);
    }
    lines.push("");

    lines.push("B. Measured in mice: MetMap 500 organ spread (Jin et al. 2020)");
    if (matchedMet) {
      lines.push(`   ${matchedMet.nLines} ${groupName(matchedMet, focusDisease)} cell ${plural(matchedMet.nLines, "line", "lines")}. Share of cell lines with metastatic potential above -2 (mean log10 potential in brackets):`);
      for (const o of ORGAN_ORDER) {
        lines.push(`   - ${o.label}: ${matchedMet.pctMet[o.key]}% (${plainNum(matchedMet.potentials[o.key])})`);
      }
      lines.push("   Scale: about -4 = not detected; above -2 = counted as metastatic in mice. Not a prediction of spread in patients.");
    } else {
      lines.push(`   ${focusDisease} is not among the ${metCount} cancer types in this dataset.`);
    }
    lines.push("");

    lines.push("C. Computer prediction: drug sensitivity model trained on GDSC2 release 8.5");
    if (matchedScreening && topDrugs.length > 0) {
      lines.push(`   ${scoredDrugs.length} drugs scored for ${groupName(matchedScreening, focusDisease)} cell lines; ${hitDrugs.length} of ${scoredDrugs.length} below the model's cut-off of -1. ${topDrugs.length} lowest predicted mean z-scores:`);
      topDrugs.forEach((d, idx) => {
        lines.push(`   ${idx + 1}. ${d.drug}: z = ${plainNum(d.score)}`);
      });
      lines.push("   Scale: z-score of predicted ln IC50; negative = more sensitive than a typical cell line. Predictions for cells in a dish, not clinical evidence.");
    } else {
      lines.push(`   ${focusDisease} is not among the ${scrCount} cancer types (${drugCount} drugs) in this dataset.`);
    }
    lines.push("");

    lines.push("D. Not known from this data");
    lines.push("   - Response in patients, safe dosing, side effects and immune effects: not measured in any of these datasets.");
    lines.push(`   - Time to grow: not recorded for any of the ${allModels.length} study cell lines.`);
    if (culture) {
      lines.push(`   - Separate catalog of ${culture.records} verified direct-patient lab cultures (snapshot ${culture.snapshot}): ${culture.complete} of ${culture.known} with a final status (${culturePct}%) completed expansion; ${culture.unresolved} unresolved. Verified records only, all cancer types combined, not linked to the cell lines above.`);
    }
    lines.push("");

    lines.push("4. SOURCES");
    lines.push(`- Dharia et al. (2021), Nature Genetics: ${sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/"}`);
    lines.push("- MetMap 500: Jin et al. (2020), Nature.");
    lines.push("- GDSC2 release 8.5 (Genomics of Drug Sensitivity in Cancer, Sanger Institute).");
    const sourceKeys = listedModels.length
      ? ["cohort", "embedding", "culture", "repository", "identity"]
      : ["cohort", "embedding", "culture"];
    for (const key of sourceKeys) {
      const src = sources[key];
      if (src && src.url) {
        lines.push(`- ${String(src.label).replaceAll("·", "-")}: ${src.url}`);
      }
    }
    if (matchingRefs.length > 0) {
      lines.push(`- Papers cited by Dharia et al. that mention ${focusDisease} (${matchingRefs.length} of ${refCount}):`);
      for (const ref of matchingRefs) {
        lines.push(`  [${ref.number}] ${ref.citation} ${ref.url}`);
      }
    } else {
      lines.push(`- None of the ${refCount} papers cited by Dharia et al. mentions ${focusDisease} in its citation.`);
    }

    return lines.join("\n");
  }

  function slugifyDisease(name) {
    return String(name || "brief")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "brief";
  }

  // Clipboard API can be blocked (insecure context, denied permission); fall back to a selection copy.
  function legacyCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.setAttribute("aria-hidden", "true");
      Object.assign(ta.style, {position: "fixed", top: "0", left: "0", width: "1px", height: "1px", opacity: "0"});
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  // Print only the brief, not the whole workspace, by handing it to a throwaway frame.
  function printBrief(title, text) {
    try {
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.setAttribute("tabindex", "-1");
      frame.title = "Print version of the discussion brief";
      Object.assign(frame.style, {position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", opacity: "0"});
      frame.dataset.p2PrintFrame = "true";
      document.body.appendChild(frame);
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc || typeof win.print !== "function") {
        frame.remove();
        return false;
      }
      doc.title = title;
      const pre = doc.createElement("pre");
      pre.textContent = text;
      Object.assign(pre.style, {
        margin: "0",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        font: "11pt/1.5 -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif",
        color: "#000",
      });
      doc.body.style.margin = "18mm 16mm";
      doc.body.appendChild(pre);
      const cleanup = () => frame.remove();
      win.addEventListener("afterprint", cleanup);
      setTimeout(cleanup, 120000);
      win.focus();
      win.print();
      return true;
    } catch {
      return false;
    }
  }

  CME.registerFeature({
    id: "p2-oncologist-brief",
    prototype: "p2_rare_cancer_navigator",
    title: "Oncologist Discussion Brief",
    slot: "secondary",

    mount(container, ctx) {
      let currentCtx = ctx;
      let notesText = "";
      const checkedMap = new Map();
      let statusTimer = null;
      let packetOpen = false;
      const {el} = ctx.ui;

      const root = el("section", {className: "cme-p2-brief-root"});
      const titleEl = el("h2", {className: "cme-p2-section-title"});
      const leadEl = el("p", {className: "cme-p2-section-lead"});
      const exampleNoteEl = el("div", {className: "cme-p2-example-note", role: "note", hidden: true});

      const checklistHeadId = ctx.uid("brief-checklist-head");
      const countEl = el("span", {className: "cme-p2-count", "aria-live": "polite"});
      const checklistHeader = el("div", {className: "cme-p2-checklist-head"},
        el("h3", {className: "cme-p2-subhead", id: checklistHeadId}, "Step 1. Choose your questions"),
        countEl
      );
      const checklistEl = el("div", {className: "cme-p2-checklist", role: "group", "aria-labelledby": checklistHeadId});

      const notesId = ctx.uid("brief-notes");
      const notesHintId = ctx.uid("brief-notes-hint");
      const notesTextarea = el("textarea", {
        id: notesId,
        className: "cme-p2-notes-textarea",
        rows: 4,
        "aria-describedby": notesHintId,
        placeholder: "For example: test results you have, treatments so far, symptoms, or what matters most to you.",
      });

      const statusEl = el("p", {className: "cme-p2-brief-status", role: "status"});
      const packetHost = el("div", {className: "cme-p2-packet-host"});

      let currentSnap = null;
      let currentQuestions = [];
      let previewPreEl = null;

      const getSelectedQuestions = () =>
        currentQuestions.filter((q) => (checkedMap.has(q.id) ? checkedMap.get(q.id) : q.defaultChecked));

      const currentBriefText = () => buildBriefText(currentSnap, getSelectedQuestions(), notesText);

      const refreshPreviewAndCount = () => {
        const selected = getSelectedQuestions();
        countEl.textContent = `${selected.length} of ${currentQuestions.length} selected`;
        if (previewPreEl && currentSnap) {
          previewPreEl.textContent = currentBriefText();
        }
      };

      const setTransientStatus = (message) => {
        statusEl.textContent = message;
        if (statusTimer) clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
          statusEl.textContent = "";
          statusTimer = null;
        }, 6000);
      };

      notesTextarea.addEventListener("input", (ev) => {
        notesText = ev.target.value;
        refreshPreviewAndCount();
      });

      const downloadBtn = el("button", {
        type: "button",
        className: "cme-btn cme-btn-primary",
        onClick: () => {
          if (!currentSnap) return;
          const filename = `oncologist-brief-${slugifyDisease(currentSnap.focusDisease)}.txt`;
          const ok = currentCtx.ui.downloadText(filename, currentBriefText(), "text/plain;charset=utf-8");
          setTransientStatus(ok ? `Downloaded ${filename}. Check your downloads folder.` : "Download is not available in this browser. Try Copy instead.");
        },
      }, "Download brief (.txt)");

      const copyBtn = el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: async () => {
          if (!currentSnap) return;
          const text = currentBriefText();
          const ok = (await currentCtx.ui.copyText(text)) || legacyCopy(text);
          setTransientStatus(ok
            ? "Copied. You can now paste the brief into an email, a message or a document."
            : "Copying is blocked in this browser. Use Download instead, or open the preview below and select the text.");
        },
      }, "Copy brief");

      const printBtn = el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: () => {
          if (!currentSnap) return;
          const ok = printBrief(`Discussion brief: ${currentSnap.focusDisease}`, currentBriefText());
          setTransientStatus(ok
            ? "Print dialog opened. Only the brief is printed, not this page."
            : "Printing is not available here. Use Download and print the file instead.");
        },
      }, "Print brief");

      const actionsEl = el("div", {className: "cme-p2-brief-actions"}, downloadBtn, copyBtn, printBtn);

      const focusDiagnosisSelect = () => {
        const select = root.closest?.(".cme-proto-shell")?.querySelector?.(".cme-p2-diagnosis-select");
        if (!select) return;
        select.scrollIntoView?.({block: "center"});
        select.focus?.();
      };

      const render = (nextCtx) => {
        currentCtx = nextCtx;
        const data = nextCtx.data;
        const rawSelected = (nextCtx.state && typeof nextCtx.state.get === "function"
          ? nextCtx.state.get().selectedDisease
          : "") || "";
        const focusDisease = data.resolveFocusDisease(rawSelected);
        const isExample = !rawSelected;
        currentSnap = buildEvidenceSnapshot(data, focusDisease, isExample);
        currentQuestions = buildTailoredQuestions(currentSnap);

        for (const q of currentQuestions) {
          if (!checkedMap.has(q.id)) {
            checkedMap.set(q.id, q.defaultChecked);
          }
        }

        const {link} = nextCtx.ui;

        titleEl.textContent = `A brief to take to your oncologist: ${focusDisease}${isExample ? " (example)" : ""}`;
        leadEl.textContent = "Pick the questions you want to ask, add your own notes, then download, copy or print a short brief. It includes a short summary of the research above for your oncologist, with sources.";

        exampleNoteEl.hidden = !isExample;
        exampleNoteEl.replaceChildren(...(isExample
          ? [
              el("span", null, `This brief is written for the example cancer, ${focusDisease}. Choose your own cancer type first so the questions and summary fit your diagnosis.`),
              el("button", {type: "button", className: "cme-btn cme-btn-secondary", onClick: focusDiagnosisSelect}, "Choose a cancer type"),
            ]
          : []));

        checklistEl.replaceChildren(...currentQuestions.map((q) => {
          const isChecked = checkedMap.has(q.id) ? checkedMap.get(q.id) : q.defaultChecked;
          const cb = el("input", {
            type: "checkbox",
            id: nextCtx.uid(`question-${q.id}`),
            className: "cme-p2-question-checkbox",
            checked: isChecked,
            onChange: (ev) => {
              checkedMap.set(q.id, ev.target.checked);
              refreshPreviewAndCount();
            },
          });
          return el("label", {className: "cme-p2-question-label"},
            cb,
            el("span", {className: "cme-p2-question-text"}, q.text)
          );
        }));

        if (notesTextarea.value !== notesText) {
          notesTextarea.value = notesText;
        }

        const refsList = currentSnap.matchingRefs.length
          ? el("ul", {className: "cme-p2-packet-refs"},
              ...currentSnap.matchingRefs.map((ref) => {
                const a = ref.url ? link("Open paper", ref.url) : null;
                if (a) a.setAttribute("aria-label", `Open paper for reference ${ref.number} (opens in a new tab)`);
                return el("li", null, el("strong", null, `[${ref.number}] `), ref.citation, " ", a);
              })
            )
          : el("p", {className: "cme-p2-empty-note"},
              `None of the ${currentSnap.refCount} papers cited by the study mentions ${focusDisease} in its citation. The main sources are listed below.`
            );

        const sourceKeys = currentSnap.listedModels.length
          ? ["study", "cohort", "embedding", "culture", "repository", "identity"]
          : ["study", "cohort", "embedding", "culture"];
        const sourceLinks = el("ul", {className: "cme-p2-packet-sources"},
          ...sourceKeys
            .map((k) => currentSnap.sources[k])
            .filter((s) => s && s.url)
            .map((s) => el("li", null, link(s.label, s.url), s.scope ? el("span", {className: "cme-p2-source-scope"}, ` ${s.scope}`) : null)),
          el("li", null, "MetMap 500: Jin et al. (2020), Nature. ", el("span", {className: "cme-p2-source-scope"}, "Spread of barcoded cancer cell lines to five organs in mice.")),
          el("li", null, "GDSC2, release 8.5. ", el("span", {className: "cme-p2-source-scope"}, "Public lab drug-testing data used to train the computer model."))
        );

        previewPreEl = el("pre", {className: "cme-p2-brief-preview", tabindex: "0", "aria-label": "Brief text preview"});
        const packetContent = el("div", {className: "cme-p2-packet-content"},
          el("div", {className: "cme-p2-packet-block"},
            el("h4", {className: "cme-p2-subhead-sm"}, "Exactly what will be downloaded, copied or printed"),
            previewPreEl
          ),
          el("div", {className: "cme-p2-packet-block"},
            el("h4", {className: "cme-p2-subhead-sm"},
              `Papers that mention ${focusDisease} (${currentSnap.matchingRefs.length} of ${currentSnap.refCount} cited by the study)`
            ),
            refsList,
            el("h4", {className: "cme-p2-subhead-sm"}, "Where the data comes from"),
            sourceLinks
          )
        );

        packetHost.replaceChildren(
          el("details", {
            className: "cme-p2-packet-details",
            open: packetOpen,
            onToggle: (event) => {
              packetOpen = Boolean(event.target.open);
            },
          },
          el("summary", {className: "cme-p2-packet-summary"}, "Preview the brief and its sources"),
          packetContent)
        );

        refreshPreviewAndCount();
      };

      root.append(
        el("header", {className: "cme-p2-section-head"}, titleEl, leadEl),
        exampleNoteEl,
        checklistHeader,
        checklistEl,
        el("div", {className: "cme-p2-notes-group"},
          el("label", {htmlFor: notesId, className: "cme-p2-subhead cme-p2-notes-label"}, "Step 2. Add your own notes (optional)"),
          el("p", {className: "cme-p2-notes-hint", id: notesHintId},
            "Notes stay in this browser tab and are only added to the brief you export. They are not saved or sent anywhere."
          ),
          notesTextarea
        ),
        el("div", {className: "cme-p2-export-group"},
          el("h3", {className: "cme-p2-subhead"}, "Step 3. Take it with you"),
          actionsEl,
          statusEl
        ),
        packetHost
      );
      container.replaceChildren(root);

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
          if (statusTimer) {
            clearTimeout(statusTimer);
            statusTimer = null;
          }
          container.replaceChildren();
        },
      };
    },
  });
})();
