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
    const reviews = targetModels.map((m) => ({ model: m, review: loadReview(m.id) }));
    const reviewed = reviews.filter((r) => r.review.status === "Reviewed");
    const followUp = reviews.filter((r) => r.review.status === "Needs follow-up");
    const unreviewed = reviews.filter((r) => r.review.status === "Unreviewed");
    const pendingReviewModels = reviews
      .filter((r) => r.review.status !== "Reviewed")
      .map((r) => r.model);

    return [
      {
        id: "repo-stock",
        title: "1. Repository availability & stock confirmation",
        statusText: targetModels.length === 0
          ? "No models in scope"
          : (unchecked.length === 0 && listed.length > 0 ? "Confirm stock" : "Action needed"),
        tone: targetModels.length === 0 ? "unknown" : "warning",
        severity: unchecked.length > 0 ? "action" : "verify",
        summary: targetModels.length === 0
          ? "No PedDep 2021 models are in the active scope. Clear the disease filter or shortlist a model to evaluate repository availability."
          : (listed.length > 0 && unchecked.length === 0
            ? `${listed.map((m) => `${m.name} (${m.repository})`).join(", ")} has a checked catalog listing; vendor stock and delivery lead time still require confirmation.`
            : `${unchecked.length} of ${targetModels.length} model(s) are not yet checked in vendor catalogs.${listed.length > 0 ? ` ${listed.map((m) => `${m.name} (${m.repository})`).join(", ")} is listed, though live stock and delivery time remain unconfirmed.` : ""}`),
        affectedModels: unchecked.length > 0 ? unchecked : listed,
      },
      {
        id: "growth-pilot",
        title: "2. Individual growth outcome verification",
        statusText: `${metrics.growthCount}/${metrics.total} individual`,
        tone: "unknown",
        severity: "verify",
        summary: `Individual PedDep growth outcomes are not recorded (0/${metrics.total} cohort; 0/${targetModels.length} in scope). Separate direct-patient catalog baseline is ${culture.complete}/${culture.known} (${culture.pct}, ${culture.unresolved} unresolved across ${culture.records} records / ${culture.uniqueModels} unique IDs, snapshot ${culture.snapshot}) and does not substitute for pilot expansion and doubling-time QC.`,
        affectedModels: targetModels,
      },
      {
        id: "mapping-26q1",
        title: "3. 26Q1 embedding & archival 20Q1 ID reconciliation",
        statusText: archival.length > 0 ? `${archival.length} archival 20Q1` : "All mapped (26Q1)",
        tone: archival.length > 0 ? "warning" : "verified",
        severity: archival.length > 0 ? "action" : "ok",
        summary: archival.length > 0
          ? `${archival.length} model(s) in scope appear only in archival 20Q1 annotations (${archival.map((m) => m.name).join(", ")}) and lack 26Q1 embedding mapping.`
          : `All ${targetModels.length} model(s) in scope map cleanly to the 26Q1 embedding release.`,
        affectedModels: archival,
      },
      {
        id: "crispr-vs-drug",
        title: "4. CRISPR screen vs. model-level drug validation",
        statusText: `${measuredInScope.length}/${targetModels.length} CRISPR measured`,
        tone: "info",
        severity: "verify",
        summary: `${measuredInScope.length}/${targetModels.length} model(s) in scope (${metrics.measuredCount}/${metrics.total} overall) have genome-scale CRISPR data from Dharia et al. 2021. Drug sensitivity matrices are cancer-type aggregates and require model-level pharmacological confirmation.`,
        affectedModels: [],
      },
      {
        id: "team-signoff",
        title: "5. Local team review sign-off",
        statusText: targetModels.length > 0 && reviewed.length === targetModels.length
          ? "All reviewed"
          : `${pendingReviewModels.length} pending`,
        tone: targetModels.length > 0 && reviewed.length === targetModels.length ? "verified" : "warning",
        severity: targetModels.length > 0 && reviewed.length === targetModels.length ? "ok" : "verify",
        summary: `Local browser review status across ${targetModels.length} model(s): ${reviewed.length} Reviewed, ${followUp.length} Needs follow-up, ${unreviewed.length} Unreviewed.`,
        affectedModels: pendingReviewModels,
      },
    ];
  }

  function buildCsvExport(rows, shortlistSet, sources, escapeCsvCell) {
    const header = [
      "DepMap_ID",
      "Model_Name",
      "Disease",
      "Lineage",
      "Cohort",
      "Repository_Availability",
      "Repository",
      "Repository_Checked",
      "Growth_Outcome",
      "CRISPR_Screening",
      "Mapping_26Q1",
      "Annotation_Release",
      "Shortlisted",
      "Local_Review_Status",
      "Local_Review_Note",
      "Local_Review_Updated_At",
      "Repository_URL",
      "Study_URL",
      "Identity_URL",
    ];
    const lines = [header.map(escapeCsvCell).join(",")];
    for (const m of rows) {
      const review = loadReview(m.id);
      const cells = [
        m.id,
        m.name,
        m.disease,
        m.lineage,
        "PedDep 2021",
        m.availability === "listed" ? "Listed" : "Not yet checked",
        m.repository || "Not yet checked",
        m.repositoryChecked || "Not yet checked",
        "Unknown for this model",
        m.screening === "measured" ? "Measured (Dharia et al. 2021)" : String(m.screening || "Unknown"),
        m.mapped ? "Mapped in 26Q1" : "Unmapped (20Q1 archival)",
        m.annotationRelease || "Unknown",
        shortlistSet.has(m.id) ? "Yes" : "No",
        review.status,
        review.note,
        review.updatedAt || "",
        m.repositoryUrl || "",
        m.studyUrl || sources.study?.url || "",
        identityUrlFor(m, sources),
      ];
      lines.push(cells.map(escapeCsvCell).join(","));
    }
    return lines.join("\r\n");
  }

  function buildAuditBriefMarkdown({
    exportedAt,
    snapshot,
    selectedDisease,
    selectedModelId,
    exportScope,
    scopeRows,
    shortlistedModels,
    metrics,
    gapItems,
    sources,
  }) {
    const archivalNames = metrics.archivalModels.map((m) => `${m.name} (${m.id})`).join(", ");
    const listedLabel = metrics.listedModels.map((m) => `${m.name} (${m.repository})`).join(", ") || "None";
    const lines = [
      "# Cancer Model Evaluation — PedDep 2021 Audit Readiness Brief",
      "",
      `- **Cohort**: PedDep 2021`,
      `- **Export Timestamp (UTC)**: ${exportedAt}`,
      `- **Dataset Snapshot**: ${snapshot}`,
      `- **Active Disease Filter**: ${selectedDisease || "None (all diseases)"}`,
      `- **Focused Model ID**: ${selectedModelId || "None"}`,
      `- **Export Scope**: ${exportScope === "filtered" ? `Filtered PedDep cohort (${scopeRows.length} models)` : `Shortlisted models (${shortlistedModels.length} models)`}`,
      "",
      "## Cohort Evidence Denominators (PedDep 2021)",
      `- **Repository listings**: ${metrics.listedCount}/${metrics.total} listed (${listedLabel}); ${metrics.uncheckedCount}/${metrics.total} not yet checked`,
      `- **Individual growth outcomes**: ${metrics.growthCount}/${metrics.total} recorded individually ("Unknown for this model" across PedDep 2021)`,
      `- **CRISPR screens**: ${metrics.measuredCount}/${metrics.total} measured in Dharia et al. 2021`,
      `- **26Q1 embedding mapping**: ${metrics.mappedCount}/${metrics.total} mapped in 26Q1; ${metrics.archivalModels.length} archival 20Q1 (${archivalNames})`,
      "",
      "## Separate Direct-Patient Catalog Baseline (Aggregate Only — Not Assigned to PedDep Models)",
      `- **Completion**: ${metrics.culture.complete}/${metrics.culture.known} known (${metrics.culture.pct})`,
      `- **Unresolved**: ${metrics.culture.unresolved}`,
      `- **Total Records / Unique IDs**: ${metrics.culture.records} records across ${metrics.culture.uniqueModels} unique model IDs`,
      `- **Catalog Snapshot**: ${metrics.culture.snapshot}`,
      "",
      `## Scoped Models (${scopeRows.length})`,
    ];

    if (scopeRows.length === 0) {
      lines.push("- No models in the current export scope.");
    } else {
      for (const m of scopeRows) {
        const rev = loadReview(m.id);
        const repoStr = m.availability === "listed"
          ? `Listed (${m.repository}, checked ${m.repositoryChecked || "unknown date"})`
          : "Not yet checked";
        const mapStr = m.mapped ? "Mapped in 26Q1" : `Unmapped (${m.annotationRelease || "20Q1"} archival)`;
        lines.push(
          `### ${m.name} (${m.id})`,
          `- **Disease / Lineage**: ${m.disease || "—"} / ${m.lineage || "—"}`,
          `- **Repository**: ${repoStr}`,
          `- **Growth Outcome**: Unknown for this model`,
          `- **CRISPR Screening**: ${m.screening === "measured" ? "Measured" : String(m.screening || "Unknown")}`,
          `- **Mapping / Release**: ${mapStr} (${m.annotationRelease || "Unknown"})`,
          `- **Local Review**: ${rev.status}${rev.note ? ` — "${rev.note}"` : ""}`,
          `- **Links**: Study: ${m.studyUrl || sources.study?.url || "N/A"} | Identity: ${identityUrlFor(m, sources)}${m.repositoryUrl ? ` | Repository: ${m.repositoryUrl}` : ""}`,
          ""
        );
      }
    }

    lines.push("## What Needs Checking Before Study Start (Gap Triage Checklist)");
    for (const item of gapItems) {
      lines.push(`- **${item.title}** [${item.statusText}]: ${item.summary}`);
    }

    lines.push("", "## Public Data & Evidence Sources");
    for (const [key, src] of Object.entries(sources)) {
      if (!src || !src.url) continue;
      lines.push(`- **${key}** (${src.label || key}): ${src.url}${src.scope ? ` — ${src.scope}` : ""}`);
    }

    return lines.join("\n");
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
    category: "Audit & Export",
    variants: [
      { id: "structured-brief", label: "Readiness Brief & Export" },
      { id: "gap-triage", label: "Gap Triage Checklist" },
    ],
    defaultVariant: "structured-brief",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let isMounted = true;
      let exportScope = "shortlist";
      let statusMessage = "";

      function render() {
        if (!isMounted || !currentCtx || !container) return;
        const ctx = currentCtx;
        const { el, badge, escapeCsvCell, downloadText, copyText } = ctx.ui;
        const st = ctx.state.get();
        const variant = ctx.variant === "gap-triage" ? "gap-triage" : "structured-brief";

        const audit = ctx.data?.audit || {};
        const allModels = Array.isArray(audit.models) ? audit.models : [];
        const sources = audit.sources || {};
        const culture = audit.culture || {};
        const overallFormat = ctx.data?.formats?.overall || {};
        const snapshot = audit.snapshot || "2026-12-13";
        const selectedDisease = (st.selectedDisease || "").trim();
        const matchDiseaseFn = ctx.data?.matchDisease;

        const modelMap = new Map(allModels.map((m) => [m.id, m]));
        const shortlistIds = Array.isArray(st.shortlist) ? st.shortlist : [];
        const shortlistSet = new Set(shortlistIds);
        const shortlistedModels = shortlistIds.map((id) => modelMap.get(id)).filter(Boolean);
        const filteredCohort = selectedDisease
          ? allModels.filter((m) => matchesDisease(m.disease, selectedDisease, matchDiseaseFn))
          : allModels;

        const metrics = computeCohortMetrics(allModels, culture, overallFormat);
        const targetModels = shortlistedModels.length > 0 ? shortlistedModels : filteredCohort;
        const gapScopeLabel = shortlistedModels.length > 0
          ? `Evaluating ${shortlistedModels.length} shortlisted model(s)`
          : `No shortlist active — evaluating ${filteredCohort.length} filtered cohort model(s)`;
        const gapItems = computeGapItems(targetModels, metrics, metrics.culture);

        const scopeRows = exportScope === "filtered" ? filteredCohort : shortlistedModels;

        const buildPayload = () => {
          const exportedAt = new Date().toISOString();
          const dateStr = exportedAt.slice(0, 10);
          const params = {
            exportedAt,
            snapshot,
            selectedDisease,
            selectedModelId: st.selectedModelId || "",
            exportScope,
            scopeRows,
            shortlistedModels,
            metrics,
            gapItems,
            sources,
          };
          return {
            dateStr,
            csv: buildCsvExport(scopeRows, shortlistSet, sources, escapeCsvCell),
            md: buildAuditBriefMarkdown(params),
            txt: buildAuditBriefText(params),
          };
        };

        const statusFeedbackEl = el("p", {
          className: "p1-export-status",
          role: "status",
        }, statusMessage || `Snapshot ${snapshot} · Ready to export ${scopeRows.length} model(s).`);

        const scopeSelectId = ctx.uid("export-scope");
        const scopeSelect = el("select", {
          id: scopeSelectId,
          "aria-label": "Choose audit export scope",
          onChange: (ev) => {
            exportScope = ev.target.value === "filtered" ? "filtered" : "shortlist";
            statusMessage = "";
            render();
          },
        },
        el("option", { value: "shortlist", selected: exportScope === "shortlist" },
          `Shortlisted models (${shortlistedModels.length})`),
        el("option", { value: "filtered", selected: exportScope === "filtered" },
          `Filtered PedDep cohort (${filteredCohort.length})`));
        scopeSelect.value = exportScope;

        const exportSection = el("section", { className: "p1-brief-summary" },
          el("div", { className: "p1-export-head" },
            el("h3", null, "Readiness Brief & Export"),
            el("div", { className: "p1-export-scope" },
              el("label", { htmlFor: scopeSelectId }, "Export scope "),
              scopeSelect
            )
          ),
          el("p", null,
            `PedDep 2021: ${metrics.listedCount}/${metrics.total} listed · ${metrics.uncheckedCount}/${metrics.total} not yet checked · ${metrics.growthCount}/${metrics.total} individual growth · ${metrics.measuredCount}/${metrics.total} CRISPR (${metrics.mappedCount} in 26Q1, ${metrics.archivalModels.length} archival 20Q1).`
          ),
          el("p", null,
            `Separate catalog baseline: ${metrics.culture.complete}/${metrics.culture.known} (${metrics.culture.pct}, ${metrics.culture.snapshot}).`
          ),
          el("div", { className: "p1-export-bar" },
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-primary",
              onClick: () => {
                const { dateStr, csv } = buildPayload();
                const ok = downloadText(`cme-p1-audit-${dateStr}.csv`, csv, "text/csv;charset=utf-8");
                statusMessage = ok
                  ? `Downloaded cme-p1-audit-${dateStr}.csv (${scopeRows.length} rows).`
                  : "CSV download prepared.";
                statusFeedbackEl.textContent = statusMessage;
              },
            }, "Download CSV"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => {
                const { dateStr, md } = buildPayload();
                const ok = downloadText(`cme-p1-audit-brief-${dateStr}.md`, md, "text/markdown;charset=utf-8");
                statusMessage = ok
                  ? `Downloaded cme-p1-audit-brief-${dateStr}.md.`
                  : "Markdown brief prepared.";
                statusFeedbackEl.textContent = statusMessage;
              },
            }, "Download Audit Brief (.md)"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => {
                const { dateStr, txt } = buildPayload();
                const ok = downloadText(`cme-p1-audit-brief-${dateStr}.txt`, txt, "text/plain;charset=utf-8");
                statusMessage = ok
                  ? `Downloaded cme-p1-audit-brief-${dateStr}.txt.`
                  : "Plain-text brief prepared.";
                statusFeedbackEl.textContent = statusMessage;
              },
            }, "Download Plain Text (.txt)"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: async () => {
                const { md } = buildPayload();
                const ok = await copyText(md);
                if (!isMounted) return;
                statusMessage = ok
                  ? "Audit brief copied to clipboard."
                  : "Clipboard copy unavailable in this browser context; use Download (.md / .txt).";
                statusFeedbackEl.textContent = statusMessage;
              },
            }, "Copy Brief")
          ),
          statusFeedbackEl
        );

        const shortlistSection = el("section", { className: "p1-shortlist-section" },
          el("div", { className: "p1-section-head" },
            el("h3", null, `Shortlisted Models (${shortlistedModels.length})`),
            badge(shortlistedModels.length > 0 ? "Active shortlist" : "Empty", shortlistedModels.length > 0 ? "info" : "unknown")
          ),
          shortlistedModels.length === 0
            ? el("div", { className: "p1-shortlist-list" },
                el("div", { className: "p1-shortlist-item" },
                  el("p", null, "No PedDep models are shortlisted yet. Add models from the roster or start with the verified catalog lead."),
                  el("div", null,
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-primary",
                      onClick: () => ctx.state.toggleShortlist("ACH-000424"),
                    }, "Add TC-71 (ACH-000424) to shortlist")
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
                  el("div", null,
                    el("strong", null, m.name),
                    " ",
                    el("code", null, m.id),
                    ` · ${m.disease || "—"}`
                  ),
                  el("div", { className: "p1-shortlist-actions" },
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-secondary",
                      onClick: () => ctx.state.set({ selectedModelId: m.id }),
                    }, "Inspect"),
                    el("button", {
                      type: "button",
                      className: "cme-btn cme-btn-secondary",
                      "aria-label": `Remove ${m.name} from shortlist`,
                      onClick: () => ctx.state.toggleShortlist(m.id),
                    }, "Remove")
                  )
                ),
                el("div", { className: "p1-shortlist-badges" },
                  m.availability === "listed"
                    ? badge(m.repository || "Listed", "verified")
                    : badge("Not yet checked", "unknown"),
                  m.mapped
                    ? badge("26Q1", "info")
                    : badge("20Q1 archival", "warning"),
                  badge("Growth: Unknown for this model", "unknown"),
                  badge(`Review: ${rev.status}`, reviewTone(rev.status))
                ),
                rev.note ? el("p", { className: "p1-shortlist-note" }, `Note: ${rev.note}`) : null);
              }))
        );

        const gapSection = el("section", { className: "p1-gap-section" },
          el("div", { className: "p1-section-head" },
            el("h3", null, "What needs checking before study start"),
            badge(gapScopeLabel, "info")
          ),
          el("ul", { className: "p1-gap-checklist" }, ...gapItems.map((item) => {
            const maxChips = variant === "gap-triage" ? 8 : 4;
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
                  dataset: { selected: isChipSelected ? "true" : "false" },
                  onClick: () => ctx.state.set({ selectedModelId: m.id }),
                }, `${m.name} (${m.id})`);
              }),
              extraCount > 0 ? el("span", { className: "p1-gap-more" }, `+${extraCount} more`) : null
            ) : null);
          }))
        );

        const stack = variant === "gap-triage"
          ? el("div", { className: "p1-exporter-stack" }, gapSection, shortlistSection, exportSection)
          : el("div", { className: "p1-exporter-stack" }, exportSection, shortlistSection, gapSection);

        container.replaceChildren(stack);
      }

      const onReviewUpdated = () => {
        if (isMounted) render();
      };

      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("cme:p1-review-updated", onReviewUpdated);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          render();
        },
        unmount() {
          isMounted = false;
          if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            window.removeEventListener("cme:p1-review-updated", onReviewUpdated);
          }
          currentCtx = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const models = ctx?.data?.audit?.models || [];
      if (models.length !== 82) {
        return { ok: false, reason: `Expected 82 PedDep models, got ${models.length}.` };
      }
      const escapeFn = ctx?.ui?.escapeCsvCell || CME?.ui?.escapeCsvCell;
      const escaped = typeof escapeFn === "function" ? escapeFn("=1+1") : "";
      if (!escaped.startsWith("\"'")) {
        return { ok: false, reason: `CSV formula injection guard failed: got '${escaped}'.` };
      }
      if (ctx?.host) {
        if (!ctx.host.querySelector(".p1-export-bar")) {
          return { ok: false, reason: "Expected .p1-export-bar element to be mounted." };
        }
        if (!ctx.host.querySelector(".p1-gap-checklist")) {
          return { ok: false, reason: "Expected .p1-gap-checklist element to be mounted." };
        }
        const badges = ctx.host.querySelectorAll(".cme-badge");
        for (const b of badges) {
          if (/unverified/i.test(b.textContent || "")) {
            return { ok: false, reason: `Disallowed 'Unverified' label in badge: '${b.textContent}'.` };
          }
        }
      }
      return { ok: true };
    },
  });
})();
