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

  // Present data source links in plain language while keeping technical labels and URLs intact.
  function describeSource(key, src, totalModels) {
    const cleanLabel = String(src.label || "").replaceAll("·", "-");
    if (key === "study") {
      return {
        label: "Childhood-cancer gene study (PedDep 2021, Dharia et al., Nature Genetics)",
        scope: `Experiments switching off genes one at a time (CRISPR screens) in ${totalModels} childhood-cancer cell lines.`,
      };
    }
    if (key === "cohort") {
      return {
        label: "Original study cell-line list (early-2020 table, 20Q1)",
        scope: `The list of ${totalModels} childhood-cancer cell lines and DepMap IDs published by the study authors.`,
      };
    }
    if (key === "embedding") {
      return {
        label: "DepMap database match (early-2026 release, 26Q1)",
        scope: "Checks which study cell lines appear in DepMap 26Q1, a public database of about 1,200 cancer cell lines.",
      };
    }
    if (key === "culture") {
      return {
        label: "Lab growth outcomes catalog (direct-patient cultures)",
        scope: "Summary of verified lab cultures grown directly from patient tumor tissue across all cancer types; not linked to individual cell lines above.",
      };
    }
    if (key === "repository") {
      return {
        label: `Research cell bank listing (${cleanLabel})`,
        scope: "Public cell bank catalog entry for this cell line. Current stock and shipping time are not confirmed.",
      };
    }
    if (key === "identity") {
      return {
        label: `Cell line ID cross-check (${cleanLabel})`,
        scope: "Public reference record confirming that this cell line’s names and IDs across databases refer to the same cells.",
      };
    }
    return {label: cleanLabel, scope: src.scope || ""};
  }

  function buildTailoredQuestions(snap) {
    const questions = [];
    const {focusDisease, matchedPeddep, allModels, matchedMet, matchedScreening, hitDrugs, scoredDrugs} = snap;

    questions.push({
      id: "q-clinical-evidence",
      defaultChecked: true,
      text: `I know lab and computer results cannot show how a treatment works in people. Which treatments for ${focusDisease} have been studied in patients, and what did those studies find? Are there patient studies (clinical trials) I should know about?`,
    });

    if (matchedPeddep.length > 0) {
      const n = matchedPeddep.length;
      questions.push({
        id: "q-peddep-relevance",
        defaultChecked: true,
        text: `A 2021 lab study (PedDep 2021, Dharia et al.) tested ${n} lab-grown ${focusDisease} cell ${plural(n, "line", "lines")}. How similar is my tumor—including its exact subtype and gene changes—to the lab cells used in studies like this?`,
      });
    } else {
      questions.push({
        id: "q-peddep-gap",
        defaultChecked: true,
        text: `The 2021 childhood-cancer lab study in this guide (PedDep 2021, ${allModels.length} cell lines) did not include ${focusDisease}. Is there other lab research or patient research (clinical trials) that applies to my specific diagnosis?`,
      });
    }

    if (matchedMet) {
      const top = topOrgans(matchedMet);
      const n = matchedMet.nLines;
      const finding = top.pct > 0
        ? `${groupName(matchedMet, focusDisease)} lab-grown cells spread most often to the ${joinList(top.labels)} (${top.pct}% of ${n} cell ${plural(n, "line", "lines")}${top.labels.length > 1 ? " each" : ""})`
        : `none of the ${n} ${groupName(matchedMet, focusDisease)} lab-grown cell ${plural(n, "line", "lines")} passed the cut-off for spreading to the five organs studied`;
      questions.push({
        id: "q-metmap-monitoring",
        defaultChecked: true,
        text: `In a mouse study (MetMap 500), ${finding}. I understand this describes lab-grown cells in mice, not people. Which parts of the body do you check or watch for my cancer, and why?`,
      });
    } else {
      questions.push({
        id: "q-metmap-gap",
        defaultChecked: false,
        text: `This guide has no mouse study of how ${focusDisease} cells spread. Which parts of the body do you check or watch for my cancer, and how often?`,
      });
    }

    if (matchedScreening && hitDrugs.length > 0) {
      const drugList = joinList(hitDrugs.slice(0, 3).map((d) => d.drug));
      questions.push({
        id: "q-gdsc2-signals",
        defaultChecked: true,
        text: `A computer program estimated that ${drugList} might strongly affect ${groupName(matchedScreening, focusDisease)} cells in a lab dish. I understand these are untested computer estimates, not treatment recommendations. Are any of these drugs—or similar drugs—being tested in patient studies (clinical trials) for my type of cancer?`,
      });
    } else if (matchedScreening && scoredDrugs.length > 0) {
      questions.push({
        id: "q-gdsc2-no-signal",
        defaultChecked: false,
        text: `A computer program scored ${scoredDrugs.length} drugs for ${groupName(matchedScreening, focusDisease)} cells in a lab dish, and none reached its cut-off for a predicted hit. What research or patient studies (clinical trials) are looking for new options for my type of cancer?`,
      });
    } else {
      questions.push({
        id: "q-gdsc2-gap",
        defaultChecked: false,
        text: `This guide has no computer drug estimates for ${focusDisease}. Would testing my tumor’s genes (molecular or genomic profiling) help find targeted treatments or patient studies (clinical trials)?`,
      });
    }

    questions.push({
      id: "q-growth-stock-gaps",
      defaultChecked: false,
      text: "If saving a sample of my tumor—or growing lab cells from it so researchers can study it—is an option for me, what would that involve, how long would it take, and how often does it work?",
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
    lines.push("VISIT BRIEF FOR MY CANCER DOCTOR (ONCOLOGIST)");
    lines.push(`Cancer type: ${focusDisease}${isExample ? " (EXAMPLE ONLY - no cancer type was chosen)" : ""}`);
    lines.push(`Prepared${prepared ? ` ${prepared}` : ""} with Cancer Model Evaluation${snapshot ? ` (data snapshot ${snapshot})` : ""}`);
    lines.push("");
    lines.push("RESEARCH INFORMATION - NOT MEDICAL ADVICE");
    lines.push(
      "This brief summarizes published lab studies on cancer cells grown in dishes and in mice, along with untested computer drug estimates. A patient or family member prepared it to support a conversation with a cancer care team. It does not diagnose cancer, predict how a person will do, or recommend any treatment."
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
    lines.push("A. Measured in the lab: childhood-cancer gene study (PedDep 2021, Dharia et al.)");
    lines.push(`   About this study: Researchers ran CRISPR screens (switching off genes one at a time) on ${allModels.length} childhood-cancer cell lines (cancer cells taken from patients and kept growing in a lab) to find which genes the cells cannot live without.`);
    if (matchedPeddep.length > 0) {
      const n = matchedPeddep.length;
      lines.push(`   ${n} of the study's ${allModels.length} cell lines ${plural(n, "is", "are")} ${focusDisease}. ${mappedPeddep.length} of ${n} ${plural(mappedPeddep.length, "is", "are")} in DepMap's early-2026 release (26Q1, a public database of these experiments on about 1,200 cancer cell lines)${archivalPeddep.length ? `; ${archivalPeddep.length} (${archivalPeddep.map((m) => m.name).join(", ")}) ${plural(archivalPeddep.length, "appears", "appear")} only in the study's early-2020 table (20Q1)` : ""}.`);
      lines.push(`   Cell line names and DepMap lookup IDs: ${matchedPeddep.map((m) => `${m.name} (${m.id})`).join(", ")}.`);
      const listedText = listedModels.length
        ? ` ${listedModels.map((m) => `${m.name} appears in a cell bank catalog (${m.repository}, checked ${m.repositoryChecked}; current stock not confirmed)`).join("; ")}.`
        : "";
      lines.push(`   Research cell bank supply: not checked for ${unknownAvailCount} of ${n}.${listedText}`);
    } else {
      lines.push(`   None of the study's ${allModels.length} cell lines is ${focusDisease}.`);
    }
    lines.push("");

    lines.push("B. Measured in mice: organ-spread study (MetMap 500, Jin et al. 2020)");
    if (matchedMet) {
      lines.push(`   Researchers put ${matchedMet.nLines} ${groupName(matchedMet, focusDisease)} lab-grown cell ${plural(matchedMet.nLines, "line", "lines")} into mice and measured which of five organs they spread to.`);
      lines.push("   Percent of cell lines passing the spread cut-off (average spread score / mean log10 metastatic potential in brackets):");
      for (const o of ORGAN_ORDER) {
        lines.push(`   - ${o.label}: ${matchedMet.pctMet[o.key]}% (score ${plainNum(matchedMet.potentials[o.key])})`);
      }
      lines.push("   How to read the score: higher means more cells reached that organ. Above -2 counts as spreading in mice; around -4 means no spread was found. This does not predict where a person's cancer will spread.");
    } else {
      lines.push(`   ${focusDisease} is not among the ${metCount} cancer groups in this mouse study.`);
    }
    lines.push("");

    lines.push("C. Computer drug estimates (untested; trained on GDSC2 release 8.5, Genomics of Drug Sensitivity in Cancer)");
    if (matchedScreening && topDrugs.length > 0) {
      lines.push(`   A computer program estimated how strongly ${scoredDrugs.length} drugs would affect ${groupName(matchedScreening, focusDisease)} cells in a lab dish compared with a typical cancer cell line.`);
      lines.push(`   Lower (more negative) scores mean a stronger estimated effect; below -1 counts as a predicted hit (${hitDrugs.length} of ${scoredDrugs.length} scored below -1).`);
      lines.push(`   Top ${topDrugs.length} strongest estimated effects (lowest predicted drug scores / mean z-scores):`);
      topDrugs.forEach((d, idx) => {
        lines.push(`   ${idx + 1}. ${d.drug}: predicted score ${plainNum(d.score)} (z-score)`);
      });
      lines.push("   How to read the score: computer estimate (z-score of predicted ln IC50) compared with a typical cancer cell line. Lower = stronger estimated effect in a lab dish. Not tested in a lab or in patients, and not a treatment recommendation.");
    } else {
      lines.push(`   ${focusDisease} is not among the ${scrCount} cancer groups (${drugCount} drugs) in this dataset.`);
    }
    lines.push("");

    lines.push("D. What is still unknown from this data");
    lines.push("   - Effect in patients: whether a treatment works, safe doses, side effects, and immune response are not measured anywhere here.");
    lines.push(`   - Time to grow: not recorded for any of the ${allModels.length} cell lines in the 2021 study.`);
    if (culture) {
      lines.push(`   - Separate catalog of ${culture.records} verified lab cultures grown directly from patient tumor tissue (snapshot ${culture.snapshot}): of ${culture.known} with a final result, ${culture.complete} (${culturePct}%) reached "expansion complete" (grew enough to be stored and shared); ${culture.unresolved} had no final result yet. Verified records only, all cancer types combined, not linked to the cell lines above.`);
    }
    lines.push("");

    lines.push("4. SOURCES");
    lines.push(`- Childhood-cancer gene study (PedDep 2021, Dharia et al., Nature Genetics): ${sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/"}`);
    lines.push("- Mouse organ-spread study (MetMap 500, Jin et al. 2020, Nature).");
    lines.push("- Public lab drug-testing database (GDSC2, Genomics of Drug Sensitivity in Cancer, release 8.5, Sanger Institute).");
    const sourceKeys = listedModels.length
      ? ["cohort", "embedding", "culture", "repository", "identity"]
      : ["cohort", "embedding", "culture"];
    for (const key of sourceKeys) {
      const src = sources[key];
      if (src && src.url) {
        const desc = describeSource(key, src, allModels.length);
        lines.push(`- ${desc.label}: ${src.url}`);
      }
    }
    if (matchingRefs.length > 0) {
      lines.push(`- Papers cited by the 2021 study (Dharia et al.) that mention ${focusDisease} (${matchingRefs.length} of ${refCount}):`);
      for (const ref of matchingRefs) {
        lines.push(`  [${ref.number}] ${ref.citation} ${ref.url}`);
      }
    } else {
      lines.push(`- None of the ${refCount} papers cited by the 2021 study (Dharia et al.) mentions ${focusDisease} in its title or listing.`);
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
    title: "Questions for Your Cancer Doctor",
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
        title: "Saves a plain text file you can open, email, or print.",
        onClick: () => {
          if (!currentSnap) return;
          const filename = `oncologist-brief-${slugifyDisease(currentSnap.focusDisease)}.txt`;
          const ok = currentCtx.ui.downloadText(filename, currentBriefText(), "text/plain;charset=utf-8");
          setTransientStatus(ok ? `Downloaded ${filename}. Check your Downloads folder.` : "Your browser blocked the download. Try Copy brief instead.");
        },
      }, "Download brief (.txt)");

      const copyBtn = el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        title: "Copies the brief so you can paste it into an email, message, or document.",
        onClick: async () => {
          if (!currentSnap) return;
          const text = currentBriefText();
          const ok = (await currentCtx.ui.copyText(text)) || legacyCopy(text);
          setTransientStatus(ok
            ? "Copied. You can now paste the brief into an email, message, or document."
            : "Your browser blocked copying. Use Download brief (.txt) instead, or open the preview below and select the text.");
        },
      }, "Copy brief");

      const printBtn = el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        title: "Opens your printer window for just this brief, not the whole web page.",
        onClick: () => {
          if (!currentSnap) return;
          const ok = printBrief(`Visit brief: ${currentSnap.focusDisease}`, currentBriefText());
          setTransientStatus(ok
            ? "Print window opened. Only your brief will print, not the rest of this page."
            : "Printing is not available here. Use Download brief (.txt) and print the file instead.");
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

        titleEl.textContent = `Visit brief for your cancer doctor (oncologist): ${focusDisease}${isExample ? " (example)" : ""}`;
        leadEl.textContent = "Use this section to get ready for your appointment. Check the questions you want to ask, add your own notes, and download, copy, or print a short brief that also includes the lab numbers and sources for your doctor.";

        exampleNoteEl.hidden = !isExample;
        exampleNoteEl.replaceChildren(...(isExample
          ? [
              el("span", null, `This brief is currently filled in for the example cancer, ${focusDisease}. Pick your own cancer type first so the questions and lab summary match your diagnosis.`),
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
                if (a) a.setAttribute("aria-label", `Open research paper for reference ${ref.number} (opens in a new tab)`);
                return el("li", null, el("strong", null, `[${ref.number}] `), ref.citation, " ", a);
              })
            )
          : el("p", {className: "cme-p2-empty-note"},
              `None of the ${currentSnap.refCount} papers cited by the 2021 study mentions ${focusDisease} in its title or listing. The main data sources are listed below.`
            );

        const sourceKeys = currentSnap.listedModels.length
          ? ["study", "cohort", "embedding", "culture", "repository", "identity"]
          : ["study", "cohort", "embedding", "culture"];
        const sourceLinks = el("ul", {className: "cme-p2-packet-sources"},
          ...sourceKeys
            .map((k) => ({key: k, src: currentSnap.sources[k]}))
            .filter(({src}) => src && src.url)
            .map(({key, src}) => {
              const desc = describeSource(key, src, currentSnap.allModels.length);
              return el("li", null, link(desc.label, src.url), desc.scope ? el("span", {className: "cme-p2-source-scope"}, ` ${desc.scope}`) : null);
            }),
          el("li", null, "Mouse organ-spread study (MetMap 500, Jin et al. 2020, Nature). ", el("span", {className: "cme-p2-source-scope"}, "A study that put cancer cells into mice and measured which of five organs they spread to.")),
          el("li", null, "Public lab drug-testing database (GDSC2, Genomics of Drug Sensitivity in Cancer, release 8.5). ", el("span", {className: "cme-p2-source-scope"}, "Lab dish drug tests used to train the computer drug-estimate program."))
        );

        previewPreEl = el("pre", {className: "cme-p2-brief-preview", tabindex: "0", "aria-label": "Brief text preview"});
        const packetContent = el("div", {className: "cme-p2-packet-content"},
          el("div", {className: "cme-p2-packet-block"},
            el("h4", {className: "cme-p2-subhead-sm"}, "Exactly what will be downloaded, copied, or printed"),
            previewPreEl
          ),
          el("div", {className: "cme-p2-packet-block"},
            el("h4", {className: "cme-p2-subhead-sm"},
              `Research papers that mention ${focusDisease} (${currentSnap.matchingRefs.length} of ${currentSnap.refCount} cited by the 2021 study)`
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
            "Notes stay only in this browser tab and are added to the brief you download, copy, or print. Nothing you type is saved online or sent anywhere."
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
