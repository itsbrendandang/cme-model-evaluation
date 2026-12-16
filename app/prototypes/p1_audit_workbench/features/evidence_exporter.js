(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p1 evidence_exporter feature.");
  }

  const REVIEW_PREFIX = "cme.p1.review.v1.";
  const REVIEW_STATUSES = ["Unreviewed", "Needs follow-up", "Reviewed"];

  function matchesDisease(modelDisease, selectedDisease, matchDiseaseFn) {
    if (!selectedDisease) return true;
    if (modelDisease === selectedDisease) return true;
    return typeof matchDiseaseFn === "function" && Boolean(matchDiseaseFn(modelDisease, selectedDisease));
  }

  function loadReview(modelId) {
    const fallback = { status: "Unreviewed", note: "", updatedAt: null };
    if (!modelId) return fallback;
    try {
      if (typeof localStorage === "undefined") return fallback;
      const raw = localStorage.getItem(REVIEW_PREFIX + modelId);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return fallback;
      return {
        status: REVIEW_STATUSES.includes(parsed.status) ? parsed.status : "Unreviewed",
        note: typeof parsed.note === "string" ? parsed.note.slice(0, 2000) : "",
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      };
    } catch {
      return fallback;
    }
  }

  function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
  }

  function slugify(text) {
    return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "models";
  }

  // Lowest predicted z-score for the model's cancer type in the bundled screening table.
  function topDrugSignal(data, disease) {
    const rows = data?.screening?.rows || [];
    const row = rows.find((candidate) => candidate.cancerType === disease)
      || rows.find((candidate) => matchesDisease(candidate.cancerType, disease, data?.matchDisease));
    let top = null;
    for (const [drug, z] of Object.entries(row?.scores || {})) {
      if (Number.isFinite(z) && (!top || z < top.z)) top = { drug, z, cohort: row.cancerType };
    }
    return top;
  }

  // Re-rendering replaces the controls, so put keyboard focus back on the equivalent new control.
  function keepFocus(host, renderFn) {
    let key = null;
    try {
      const active = host.ownerDocument?.activeElement;
      if (active && active !== host && host.contains(active)) key = active.dataset?.focusKey || null;
    } catch {
      key = null;
    }
    renderFn();
    if (!key) return;
    try {
      const next = host.querySelector(`[data-focus-key="${key}"]`);
      if (next && !next.disabled && typeof next.focus === "function") next.focus({ preventScroll: true });
    } catch {
      // Focus restoration is best effort.
    }
  }

  // Bring the selected-model panel (rendered by the roster module) into view.
  function revealInspector(container) {
    try {
      const pane = container.closest(".proto-p1_audit_workbench")?.querySelector(".p1-inspector");
      if (!pane || typeof pane.scrollIntoView !== "function") return;
      const calm = typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      pane.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    } catch {
      // Scrolling is a convenience only.
    }
  }

  function reviewTone(status) {
    if (status === "Reviewed") return "verified";
    if (status === "Needs follow-up") return "warning";
    return "unknown";
  }

  function identityUrlFor(model, sources) {
    if (model.id === "ACH-000424" && sources.identity?.url) {
      return sources.identity.url;
    }
    return `https://www.cellosaurus.org/search?input=${encodeURIComponent(model.id)}`;
  }

  function computeCohortMetrics(allModels, culture, overallFormat) {
    const total = allModels.length;
    const listedModels = allModels.filter((m) => m.availability === "listed");
    const uncheckedCount = Math.max(0, total - listedModels.length);
    const growthCount = allModels.filter((m) => m.growth && m.growth !== "unknown").length;
    const measuredCount = allModels.filter((m) => m.screening === "measured").length;
    const mappedCount = allModels.filter((m) => m.mapped === true).length;
    const archivalModels = allModels.filter((m) => !m.mapped);

    const complete = Number(culture.complete ?? overallFormat.complete ?? 0);
    const known = Number(culture.known ?? overallFormat.known ?? 0);
    const unresolved = Number(culture.unresolved ?? overallFormat.unresolved ?? 0);
    const records = Number(culture.records ?? overallFormat.records ?? 0);
    const uniqueModels = Number(culture.uniqueModels ?? overallFormat.uniqueModels ?? 0);
    const snapshot = culture.snapshot || overallFormat.snapshot || "Unknown";
    const pct = overallFormat.completion
      ? overallFormat.completion
      : (known > 0 ? ((complete / known) * 100).toFixed(1) + "%" : "—");

    return {
      total,
      listedModels,
      listedCount: listedModels.length,
      uncheckedCount,
      growthCount,
      measuredCount,
      mappedCount,
      archivalModels,
      culture: { complete, known, unresolved, records, uniqueModels, snapshot, pct },
    };
  }

  function computeGapItems(targetModels, metrics, culture) {
    const unchecked = targetModels.filter((m) => m.availability !== "listed");
    const listed = targetModels.filter((m) => m.availability === "listed");
    const archival = targetModels.filter((m) => !m.mapped);
    const measuredInScope = targetModels.filter((m) => m.screening === "measured");
    const growthInScope = targetModels.filter((m) => m.growth && m.growth !== "unknown");
    const reviews = targetModels.map((m) => ({ model: m, review: loadReview(m.id) }));
    const reviewed = reviews.filter((r) => r.review.status === "Reviewed");
    const followUp = reviews.filter((r) => r.review.status === "Needs follow-up");
    const unreviewed = reviews.filter((r) => r.review.status === "Unreviewed");
    const pendingReviewModels = reviews
      .filter((r) => r.review.status !== "Reviewed")
      .map((r) => r.model);
    const inScope = targetModels.length;
    const listedNames = listed.map((m) => `${m.name} (${m.repository})`).join(", ");
    const allReviewed = inScope > 0 && reviewed.length === inScope;

    return [
      {
        id: "repo-stock",
        title: "1. Check the cell bank listing and stock",
        statusText: inScope === 0
          ? "No models in scope"
          : (unchecked.length === 0 ? "Confirm stock" : `${unchecked.length} not checked`),
        tone: inScope === 0 ? "unknown" : "warning",
        severity: unchecked.length > 0 ? "action" : "verify",
        summary: inScope === 0
          ? "There are no cell lines in this group. Show all cancer types or add a cell line to your shortlist to see what needs checking."
          : (unchecked.length === 0
            ? `${listedNames} ${listed.length === 1 ? "has" : "have"} a checked cell bank catalog page. Ask the cell bank if cells are in stock and how long delivery will take.`
            : `No cell bank catalog page has been checked for ${unchecked.length} of ${plural(inScope, "cell line", "cell lines")} in this group.${listed.length > 0 ? ` ${listedNames} ${listed.length === 1 ? "has" : "have"} a listing, but stock and delivery time are not confirmed.` : ""}`),
        affectedModels: unchecked.length > 0 ? unchecked : listed,
      },
      {
        id: "growth-pilot",
        title: "2. Check whether the cells grow in the lab",
        statusText: `${growthInScope.length} of ${inScope} recorded`,
        tone: "unknown",
        severity: "verify",
        summary: `The 2021 PedDep study does not record whether each cell line grew enough to store and share (${growthInScope.length} of ${inScope} in this group; ${metrics.growthCount} of ${metrics.total} overall). For context only, a separate catalog of patient-derived cell cultures reports ${culture.complete} of ${culture.known} cultures with a known result grew enough to store and share (${culture.pct}; ${culture.unresolved} results unclear; ${culture.records} records for ${culture.uniqueModels} cell line IDs; data from ${culture.snapshot}). These totals are not about the PedDep cell lines. Test growth for each cell line before a study; the separate catalog cannot replace that test.`,
        affectedModels: targetModels,
      },
      {
        id: "mapping-26q1",
        title: "3. Match the cell line to DepMap",
        statusText: inScope === 0
          ? "No models in scope"
          : (archival.length > 0 ? `${archival.length} only in 20Q1` : "All matched"),
        tone: inScope === 0 ? "unknown" : (archival.length > 0 ? "warning" : "verified"),
        severity: archival.length > 0 ? "action" : "ok",
        summary: inScope === 0
          ? "There are no cell lines in this group."
          : (archival.length > 0
            ? `${plural(archival.length, "cell line", "cell lines")} in this group (${archival.map((m) => m.name).join(", ")}) appear only in the older DepMap 20Q1 records, not the early-2026 DepMap 26Q1 release. Check the cell line catalogue number before using 26Q1 data.`
            : `${inScope === 1 ? "This cell line has" : `All ${inScope} cell lines have`} a match in the early-2026 DepMap release (26Q1). DepMap is a public database of gene-switching experiments on about 1,200 cancer cell lines.`),
        affectedModels: archival,
      },
      {
        id: "crispr-vs-drug",
        title: "4. Separate gene experiments from drug estimates",
        statusText: `${measuredInScope.length} of ${inScope} gene experiments recorded`,
        tone: "info",
        severity: "verify",
        summary: `${measuredInScope.length} of ${plural(inScope, "cell line", "cell lines")} in this group (${metrics.measuredCount} of ${metrics.total} overall) have results from the 2021 study's CRISPR screens. A CRISPR screen switches off genes one at a time to find which ones cancer cells need to live. Drug scores here are computer estimates for a cancer type, not results from these cell lines. They have not been tested in the lab or in patients.`,
        affectedModels: [],
      },
      {
        id: "team-signoff",
        title: "5. Your review",
        statusText: allReviewed ? "All reviewed" : `${pendingReviewModels.length} to review`,
        tone: allReviewed ? "verified" : "warning",
        severity: allReviewed ? "ok" : "verify",
        summary: `Review status for ${plural(inScope, "cell line", "cell lines")} in this group is saved only in this browser: ${reviewed.length} reviewed, ${followUp.length} needing follow-up, ${unreviewed.length} not reviewed.`,
        affectedModels: pendingReviewModels,
      },
    ];
  }

  function buildCsvExport(rows, shortlistSet, sources, escapeCsvCell, signalFor) {
    const header = [
      "DepMap_ID",
      "Model_Name",
      "Cancer_Type",
      "Lineage",
      "Cohort",
      "Repository_Listing",
      "Repository",
      "Repository_Checked_Date",
      "Growth_Outcome",
      "CRISPR_Screen",
      "DepMap_26Q1_Match",
      "Annotation_Release",
      "Top_Predicted_Drug",
      "Predicted_Z_Score",
      "Prediction_Cancer_Type",
      "Shortlisted",
      "Review_Status",
      "Review_Note",
      "Review_Updated_At_UTC",
      "Repository_URL",
      "Study_URL",
      "Identity_URL",
    ];
    const lines = [header.map(escapeCsvCell).join(",")];
    for (const m of rows) {
      const review = loadReview(m.id);
      const signal = signalFor(m);
      const cells = [
        m.id,
        m.name,
        m.disease,
        m.lineage,
        "PedDep 2021",
        m.availability === "listed" ? "Listed" : "Not checked yet",
        m.repository || "",
        m.repositoryChecked || "",
        m.growth && m.growth !== "unknown" ? m.growth : "Not recorded",
        m.screening === "measured" ? "Measured (Dharia et al. 2021)" : String(m.screening || "Unknown"),
        m.mapped ? "Matched" : "Not in 26Q1 (archival 20Q1 only)",
        m.annotationRelease || "Unknown",
        signal ? signal.drug : "",
        null,
        signal ? signal.cohort : "",
        shortlistSet.has(m.id) ? "Yes" : "No",
        review.status,
        review.note,
        review.updatedAt || "",
        m.repositoryUrl || "",
        m.studyUrl || sources.study?.url || "",
        identityUrlFor(m, sources),
      ].map(escapeCsvCell);
      // The z-score is our own number; write it plainly so a leading minus sign stays numeric.
      cells[13] = signal ? `"${signal.z.toFixed(2)}"` : '""';
      lines.push(cells.join(","));
    }
    // A byte-order mark lets spreadsheet apps read review notes with non-ASCII characters.
    return "﻿" + lines.join("\r\n") + "\r\n";
  }

  function buildAuditBriefMarkdown({
    exportedAt,
    snapshot,
    selectedDisease,
    selectedModel,
    scopeLabel,
    scopeRows,
    metrics,
    gapItems,
    gapScopeLabel,
    sources,
    signalFor,
  }) {
    const archivalNames = metrics.archivalModels.map((m) => `${m.name} (${m.id})`).join(", ");
    const listedLabel = metrics.listedModels.map((m) => `${m.name} (${m.repository})`).join(", ") || "none";
    const lines = [
      "# 2021 PedDep childhood cancer cell line review",
      "",
      "This brief helps researchers check what is known about each cancer model (cell line) before a lab study. A cell line is cancer cells taken from a patient and kept growing in a lab. These are lab records, not information about patients, and this brief is not medical advice.",
      "",
      `- **File created (time shown in UTC)**: ${exportedAt}`,
      `- **Data snapshot**: ${snapshot}`,
      `- **Cancer type filter**: ${selectedDisease || "All cancer types"}`,
      `- **Selected cell line**: ${selectedModel ? `${selectedModel.name} (${selectedModel.id})` : "None"}`,
      `- **Cell lines in this file**: ${scopeLabel}`,
      "",
      `## What is known about all ${metrics.total} cell lines in the study`,
      `- **Gene-switching experiments (CRISPR screens)**: ${metrics.measuredCount} of ${metrics.total} have results from the 2021 study. These experiments switch off genes one at a time to find which genes cancer cells need to live.`,
      `- **Matched to DepMap**: ${metrics.mappedCount} of ${metrics.total} match the early-2026 release (26Q1)${metrics.archivalModels.length ? `; ${metrics.archivalModels.length} appear only in older 20Q1 records (${archivalNames})` : ""}. DepMap is a public database of gene-switching experiments on about 1,200 cancer cell lines.`,
      `- **Cell bank catalog page checked**: ${metrics.listedCount} of ${metrics.total} (${listedLabel}); ${metrics.uncheckedCount} not checked yet. A page listing does not confirm that cells are in stock.`,
      `- **Growth result for these cell lines**: ${metrics.growthCount} of ${metrics.total}. “Expansion complete” means the cells grew enough to store and share.`,
      "",
      "## Separate culture catalog (not linked to individual PedDep cell lines)",
      `- **Grew enough to store and share**: ${metrics.culture.complete} of ${metrics.culture.known} culture records with a known result (${metrics.culture.pct})`,
      `- **Results unclear**: ${metrics.culture.unresolved}`,
      `- **Catalog records**: ${metrics.culture.records} records for ${metrics.culture.uniqueModels} cell line IDs`,
      `- **Catalog data date**: ${metrics.culture.snapshot}`,
      "",
      `## Cell lines in this file (${scopeRows.length})`,
    ];

    if (scopeRows.length === 0) {
      lines.push("- No cell lines in this file.", "");
    } else {
      for (const m of scopeRows) {
        const rev = loadReview(m.id);
        const signal = signalFor(m);
        const repoStr = m.availability === "listed"
          ? `Listed (${m.repository}, checked ${m.repositoryChecked || "date not recorded"}); stock and delivery time not confirmed`
          : "Not checked yet";
        const mapStr = m.mapped
          ? `Matched (annotation release ${m.annotationRelease || "26Q1"})`
          : `Not in 26Q1 (archival ${m.annotationRelease || "20Q1"} annotations only)`;
        lines.push(
          `### ${m.name} (${m.id})`,
          `- **Cancer type / tissue group**: ${m.disease || "Not recorded"} / ${m.lineage || "Not recorded"}`,
          `- **Gene-switching experiment (CRISPR screen)**: ${m.screening === "measured" ? "Results recorded" : String(m.screening || "Not known")}`,
          `- **DepMap early-2026 release (26Q1)**: ${mapStr}`,
          `- **Cell bank catalog page**: ${repoStr}`,
          `- **Did the cells grow enough to store and share?**: No result recorded for this cell line`,
          `- **Computer-estimated drug effect (z-score)**: ${signal ? `${signal.drug} (z-score ${signal.z.toFixed(2)}), estimated for the ${signal.cohort} cancer type (GDSC2 v8.5); not tested on this cell line or in patients. Lower, more negative scores mean a stronger predicted effect; below −1 counts as a predicted hit.` : "No estimate because the drug experiment table has no data for this cancer type."}`,
          `- **Your review**: ${rev.status === "Unreviewed" ? "Not reviewed" : rev.status}${rev.note ? ` — "${rev.note}"` : ""}`,
          `- **Links**: 2021 study: ${m.studyUrl || sources.study?.url || "No link"} | Cell line catalogue: ${identityUrlFor(m, sources)}${m.repositoryUrl ? ` | Cell bank listing: ${m.repositoryUrl}` : ""}`,
          ""
        );
      }
    }

    lines.push("## What to check before starting a lab study", "These checks help a lab confirm that the cell line and evidence are ready for the planned work.", `Applies to: ${gapScopeLabel}.`, "");
    for (const item of gapItems) {
      lines.push(`- **${item.title}** [${item.statusText}]: ${item.summary}`);
    }

    lines.push("", "## Data sources");
    for (const [key, src] of Object.entries(sources)) {
      if (!src || !src.url) continue;
      lines.push(`- **${src.label || key}**: ${src.url}${src.scope ? ` — ${src.scope}` : ""}`);
    }

    return lines.join("\n") + "\n";
  }

  function buildAuditBriefText(params) {
    return buildAuditBriefMarkdown(params)
      .replace(/^#{1,3}\s+/gm, "")
      .replace(/\*\*/g, "");
  }

  CME.registerFeature({
    id: "p1-evidence-exporter",
    prototype: "p1_audit_workbench",
    title: "Shortlist, Gap Triage & Audit Export",
    slot: "secondary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let isMounted = true;
      let exportScope = "shortlist";
      let statusMessage = "";

      function render() {
        if (!isMounted || !currentCtx || !container) return;
        keepFocus(container, build);
      }

      function build() {
        const ctx = currentCtx;
        const { el, badge, escapeCsvCell, downloadText, copyText } = ctx.ui;
        const st = ctx.state.get();

        const audit = ctx.data?.audit || {};
        const allModels = Array.isArray(audit.models) ? audit.models : [];
        const sources = audit.sources || {};
        const culture = audit.culture || {};
        const overallFormat = ctx.data?.formats?.overall || {};
        const snapshot = audit.snapshot || "2026-12-13";
        const selectedDisease = (st.selectedDisease || "").trim();
        const matchDiseaseFn = ctx.data?.matchDisease;
        const signalFor = (m) => topDrugSignal(ctx.data, m.disease);

        const modelMap = new Map(allModels.map((m) => [m.id, m]));
        const shortlistIds = Array.isArray(st.shortlist) ? st.shortlist : [];
        const shortlistSet = new Set(shortlistIds);
        const shortlistedModels = shortlistIds.map((id) => modelMap.get(id)).filter(Boolean);
        const filteredCohort = selectedDisease
          ? allModels.filter((m) => matchesDisease(m.disease, selectedDisease, matchDiseaseFn))
          : allModels;
        const cohortLabel = selectedDisease
          ? `${selectedDisease} cell lines (${filteredCohort.length})`
          : `All 2021 PedDep cell lines (${filteredCohort.length})`;

        const metrics = computeCohortMetrics(allModels, culture, overallFormat);
        const targetModels = shortlistedModels.length > 0 ? shortlistedModels : filteredCohort;
        const gapScopeLabel = shortlistedModels.length > 0
          ? `Your ${plural(shortlistedModels.length, "shortlisted cell line", "shortlisted cell lines")}`
          : (selectedDisease
            ? `Your shortlist is empty, so this includes all ${plural(filteredCohort.length, `${selectedDisease} cell line`, `${selectedDisease} cell lines`)}`
            : `Your shortlist is empty, so this includes all ${filteredCohort.length} cell lines`);
        const gapItems = computeGapItems(targetModels, metrics, metrics.culture);

        const scopeRows = exportScope === "filtered" ? filteredCohort : shortlistedModels;
        const scopeLabel = exportScope === "filtered"
          ? cohortLabel
          : `Shortlisted cell lines (${shortlistedModels.length})`;
        const scopeSlug = exportScope === "filtered"
          ? (selectedDisease ? slugify(selectedDisease) : "all-models")
          : "shortlist";
        const nothingToExport = scopeRows.length === 0;

        const selectModel = (modelId) => {
          ctx.state.set({ selectedModelId: modelId });
          revealInspector(container);
        };

        const buildPayload = () => {
          const exportedAt = new Date().toISOString();
          const dateStr = exportedAt.slice(0, 10);
          const params = {
            exportedAt,
            snapshot,
            selectedDisease,
            selectedModel: modelMap.get(st.selectedModelId) || null,
            scopeLabel,
            scopeRows,
            metrics,
            gapItems,
            gapScopeLabel,
            sources,
            signalFor,
          };
          return {
            csvName: `peddep-2021-${scopeSlug}-${dateStr}.csv`,
            briefName: `peddep-2021-${scopeSlug}-audit-brief-${dateStr}`,
            csv: buildCsvExport(scopeRows, shortlistSet, sources, escapeCsvCell, signalFor),
            md: buildAuditBriefMarkdown(params),
            txt: buildAuditBriefText(params),
          };
        };

        const readyMessage = nothingToExport
          ? (exportScope === "shortlist"
            ? "Your shortlist is empty. Add a cell line or change “Cell lines to include.” You can still export the study totals."
            : "No cell lines match this cancer type. You can still export the study totals.")
          : `Ready to export ${plural(scopeRows.length, "cell line", "cell lines")} · data snapshot ${snapshot}.`;
        const statusFeedbackEl = el("p", {
          className: "p1-export-status",
          role: "status",
          dataset: { state: statusMessage ? "done" : "ready" },
        }, statusMessage || readyMessage);
        const announce = (message) => {
          statusMessage = message;
          statusFeedbackEl.textContent = message;
          statusFeedbackEl.dataset.state = "done";
        };

        const scopeSelectId = ctx.uid("export-scope");
        const scopeSelect = el("select", {
          id: scopeSelectId,
          dataset: { focusKey: "export-scope" },
          onChange: (ev) => {
            exportScope = ev.target.value === "filtered" ? "filtered" : "shortlist";
            statusMessage = "";
            render();
          },
        },
        el("option", { value: "shortlist", selected: exportScope === "shortlist" },
          `Shortlisted cell lines (${shortlistedModels.length})`),
        el("option", { value: "filtered", selected: exportScope === "filtered" }, cohortLabel));
        scopeSelect.value = exportScope;

        const copyButton = el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          dataset: { focusKey: "export-copy" },
          onClick: async () => {
            const { md } = buildPayload();
            const ok = await copyText(md);
            if (!isMounted) return;
            announce(ok
              ? "Report copied to the clipboard as formatted text."
              : "Copying is not available in this browser. Use a download button instead.");
            if (ok) {
              copyButton.textContent = "Copied ✓";
              setTimeout(() => {
                copyButton.textContent = "Copy report";
              }, 2000);
            }
          },
        }, "Copy report");

        const exportSection = el("section", { className: "p1-brief-summary" },
          el("div", { className: "p1-export-head" },
            el("div", null,
              el("h2", null, "Download or copy a report"),
              el("p", null,
                "Use these files to share what has been checked. The table file (CSV) has one row per cell line and includes your notes. The report explains study totals, checks to make and data sources.")
            ),
            el("div", { className: "p1-export-scope" },
              el("label", { htmlFor: scopeSelectId }, "Cell lines to include"),
              scopeSelect
            )
          ),
          el("div", { className: "p1-export-bar" },
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-primary",
              disabled: nothingToExport,
              dataset: { focusKey: "export-csv" },
              onClick: () => {
                const { csvName, csv } = buildPayload();
                const ok = downloadText(csvName, csv, "text/csv;charset=utf-8");
                announce(ok
                  ? `Downloaded ${csvName} (${plural(scopeRows.length, "cell line", "cell lines")}).`
                  : "The download could not start in this browser.");
              },
            }, "Download table (CSV)"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { focusKey: "export-md" },
              onClick: () => {
                const { briefName, md } = buildPayload();
                const ok = downloadText(`${briefName}.md`, md, "text/markdown;charset=utf-8");
                announce(ok ? `Downloaded ${briefName}.md.` : "The download could not start in this browser.");
              },
            }, "Download formatted text report"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { focusKey: "export-txt" },
              onClick: () => {
                const { briefName, txt } = buildPayload();
                const ok = downloadText(`${briefName}.txt`, txt, "text/plain;charset=utf-8");
                announce(ok ? `Downloaded ${briefName}.txt.` : "The download could not start in this browser.");
              },
            }, "Download plain text report"),
            copyButton
          ),
          statusFeedbackEl
        );

        const shortlistSection = el("section", { className: "p1-shortlist-section" },
          el("div", { className: "p1-section-head" },
            el("h2", null, `Cell lines on your shortlist (${shortlistedModels.length})`),
            el("p", null, "Save cell lines you may want to study, then review the evidence and open questions for each one.")
          ),
          shortlistedModels.length === 0
            ? el("div", { className: "p1-shortlist-list" },
                el("div", { className: "p1-shortlist-item p1-empty-state" },
                  el("p", null, "No cell lines are on your shortlist yet. Tick a box in the list above, or start with TC-71, the one line with a checked cell bank catalog page. This does not confirm stock."),
                  el("div", null,
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-primary",
                      dataset: { focusKey: "shortlist-add-tc71" },
                      onClick: () => ctx.state.toggleShortlist("ACH-000424"),
                    }, "Add TC-71 to shortlist")
                  )
                )
              )
            : el("ul", { className: "p1-shortlist-list" }, ...shortlistedModels.map((m) => {
                const rev = loadReview(m.id);
                const isFocused = m.id === st.selectedModelId;
                return el("li", {
                  className: `p1-shortlist-item${isFocused ? " is-selected" : ""}`,
                },
                el("div", { className: "p1-shortlist-top" },
                  el("div", { className: "p1-shortlist-name" },
                    el("strong", null, m.name),
                    " ",
                    el("code", null, m.id),
                    ` · ${m.disease || "Cancer type not recorded"}`
                  ),
                  el("div", { className: "p1-shortlist-actions" },
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-secondary",
                      "aria-label": `View details for ${m.name}`,
                      dataset: { focusKey: `shortlist-view-${m.id}` },
                      onClick: () => selectModel(m.id),
                    }, "View details"),
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-secondary",
                      "aria-label": `Remove ${m.name} from shortlist`,
                      dataset: { focusKey: `shortlist-remove-${m.id}` },
                      onClick: () => ctx.state.toggleShortlist(m.id),
                    }, "Remove")
                  )
                ),
                el("div", { className: "p1-shortlist-badges" },
                  m.availability === "listed"
                    ? badge(`Repository: ${m.repository || "listed"}`, "verified")
                    : badge("Cell bank: not checked", "unknown"),
                  m.mapped
                    ? badge("DepMap early-2026: matched", "info")
                    : badge("DepMap: older release only", "warning"),
                  badge("Growth result: not recorded", "unknown"),
                  badge(`Review: ${rev.status === "Unreviewed" ? "Not reviewed" : rev.status}`, reviewTone(rev.status))
                ),
                rev.note ? el("p", { className: "p1-shortlist-note" }, `Note: ${rev.note}`) : null);
              }))
        );

        const gapSection = el("section", { className: "p1-gap-section" },
          el("div", { className: "p1-section-head" },
            el("h2", null, "What to check before a lab study"),
            el("p", null, "Review these open questions before a lab relies on the selected cell lines. The counts show how many cell lines need each check."),
            el("p", { className: "p1-gap-scope" }, `${gapScopeLabel}.`)
          ),
          el("ul", { className: "p1-gap-checklist" }, ...gapItems.map((item) => {
            const maxChips = 4;
            const shownChips = item.affectedModels.slice(0, maxChips);
            const extraCount = item.affectedModels.length - shownChips.length;
            return el("li", {
              className: "p1-gap-item",
              dataset: { severity: item.severity },
            },
            el("div", { className: "p1-gap-item-head" },
              el("strong", null, item.title),
              badge(item.statusText, item.tone)
            ),
            el("p", { className: "p1-gap-summary" }, item.summary),
            shownChips.length > 0 ? el("div", { className: "p1-chip-list" },
              ...shownChips.map((m) => {
                const isChipSelected = m.id === st.selectedModelId;
                return el("button", {
                  type: "button",
                  className: "p1-model-chip",
                  "aria-pressed": String(isChipSelected),
                  title: `View details for ${m.name}`,
                  dataset: { selected: isChipSelected ? "true" : "false", focusKey: `chip-${item.id}-${m.id}` },
                  onClick: () => selectModel(m.id),
                }, `${m.name} (${m.id})`);
              }),
              extraCount > 0 ? el("span", { className: "p1-gap-more" }, `and ${extraCount} more`) : null
            ) : null);
          }))
        );

        container.replaceChildren(el("div", { className: "p1-exporter-stack" }, shortlistSection, gapSection, exportSection));
      }

      // Review notes fire an event per keystroke; re-read stored reviews once typing pauses.
      let reviewTimer = null;
      const onReviewUpdated = () => {
        clearTimeout(reviewTimer);
        reviewTimer = setTimeout(() => {
          if (isMounted) render();
        }, 300);
      };

      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("cme:p1-review-updated", onReviewUpdated);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          // A finished-export message no longer describes the scope once the shortlist or cancer type changes.
          if (!nextCtx.changed || nextCtx.changed.some((key) => key !== "selectedModelId")) statusMessage = "";
          render();
        },
        unmount() {
          isMounted = false;
          clearTimeout(reviewTimer);
          if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            window.removeEventListener("cme:p1-review-updated", onReviewUpdated);
          }
          currentCtx = null;
          container.replaceChildren();
        },
      };
    },
  });
})();
