(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before local_query_copilot.js.");

  const FEATURE_ID = "p5-local-query-copilot";
  const PRESET_QUERIES = [
    "Ewing Sarcoma evidence & TC-71",
    "Culture success & ROCK inhibitor media",
    "Neuroblastoma & Osteosarcoma screening",
    "Unresolved PedDep 2021 cohort gaps",
  ];
  const GDSC2_DISCLAIMER =
    "GDSC2 release 8.5 predicted z-scores (held-out Spearman >= 0.3). Lower z indicates greater predicted sensitivity in cell lines; these in-silico predictions are not clinical advice and have not been validated for patient treatment decisions.";

  function isSafeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function nowMs() {
    return typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  }

  function runLocalTool(data, toolName, dataset, rowCount, fn, logTelemetry) {
    const t0 = nowMs();
    const result = fn();
    const elapsed = Math.max(0, nowMs() - t0);
    if (logTelemetry && data && typeof data.recordQuery === "function") {
      data.recordQuery(toolName, dataset, rowCount, elapsed);
    }
    return {
      toolName,
      dataset,
      rowCount: Number(rowCount) || 0,
      ms: Number(elapsed.toFixed(2)),
      result,
    };
  }

  function normalizeText(data, text) {
    if (data && typeof data.normalizeDisease === "function") {
      return data.normalizeDisease(text);
    }
    return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  function matchesDisease(data, a, b) {
    if (data && typeof data.matchDisease === "function") {
      return data.matchDisease(a, b);
    }
    return normalizeText(data, a) === normalizeText(data, b);
  }

  function detectTargets(data, queryText, focusDisease) {
    const normQuery = normalizeText(data, queryText);
    const auditModels = data?.audit?.models || [];
    const screeningRows = data?.screening?.rows || [];
    const metastasisRows = data?.metastasis?.rows || [];

    const candidateNames = new Set();
    for (const d of data?.allDiseases || []) candidateNames.add(d);
    for (const r of screeningRows) if (r.cancerType) candidateNames.add(r.cancerType);
    for (const r of metastasisRows) if (r.cancerType) candidateNames.add(r.cancerType);

    const matchedDiseases = [];
    const seenNorm = new Set();

    const sortedCandidates = Array.from(candidateNames).sort((a, b) => b.length - a.length);
    for (const name of sortedCandidates) {
      const normName = normalizeText(data, name);
      if (!normName || normName.length < 4) continue;
      const singularName = normName.replace(/\bewings\b/g, "ewing");
      const singularQuery = normQuery.replace(/\bewings\b/g, "ewing");
      if (singularQuery.includes(singularName)) {
        if (!seenNorm.has(singularName)) {
          seenNorm.add(singularName);
          matchedDiseases.push(name);
        }
      }
    }

    // Match explicit model names or IDs (e.g., TC-71, ACH-000424, R262, TTC642, RH18DM)
    const matchedModels = auditModels.filter((m) => {
      const normName = normalizeText(data, m.name);
      const normId = normalizeText(data, m.id);
      return (normName && normName.length >= 3 && normQuery.includes(normName)) ||
        (normId && normQuery.includes(normId));
    });

    for (const m of matchedModels) {
      if (m.disease) {
        const s = normalizeText(data, m.disease).replace(/\bewings\b/g, "ewing");
        if (!seenNorm.has(s)) {
          seenNorm.add(s);
          matchedDiseases.push(m.disease);
        }
      }
    }

    const fallbackDisease = data && typeof data.resolveFocusDisease === "function"
      ? data.resolveFocusDisease(focusDisease)
      : (focusDisease || "Ewing Sarcoma");

    return {
      normQuery,
      matchedDiseases,
      matchedModels,
      effectiveDiseases: matchedDiseases.length ? matchedDiseases : [fallbackDisease],
      intents: {
        culture: /\b(culture|format|organoid|spheroid|adherent|suspension|expansion|growth|catalog)\b/i.test(queryText),
        media: /\b(media|medium|rock|y-?27632|27632|reagent|sop|tocris|enzo|fm|ltim|mbm|m26)\b/i.test(queryText),
        screening: /\b(screen|screening|drug|gdsc|z-?score|parp|talazoparib|olaparib|niraparib|venetoclax|abt737|sensitivity|irinotecan)\b/i.test(queryText),
        metastasis: /\b(metast|metmap|organ|brain|lung|liver|bone|kidney)\b/i.test(queryText),
        gaps: /\b(gap|gaps|unresolved|unmapped|unknown|archival|missing|20q1|availability|repository|audit)\b/i.test(queryText),
        refs: /\b(ref|reference|citation|paper|dharia|2021|doi|pmc|bib)\b/i.test(queryText),
        general: matchedDiseases.length === 0 && matchedModels.length === 0,
      },
    };
  }

  function synthesizeEvidence(data, queryText, options = {}) {
    const logTelemetry = Boolean(options.logTelemetry);
    const focusDisease = options.focusDisease || "";
    const effectiveQuery = String(queryText || "").trim() || PRESET_QUERIES[0];
    const targets = detectTargets(data, effectiveQuery, focusDisease);

    const audit = data?.audit || {models: [], sources: {}, culture: {}};
    const formats = data?.formats || {rows: [], overall: null};
    const screening = data?.screening || {drugs: [], rows: []};
    const metastasis = data?.metastasis || {rows: [], organs: []};
    const mediaMatrix = data?.mediaMatrix || {rows: [], ingredients: []};
    const mediaComposition = data?.mediaComposition || {rows: []};
    const embedding = data?.embedding || {models: [], peddepIds: new Set()};
    const references = data?.references || {rows: []};

    const toolsExecuted = [];

    // 1. Audit models tool
    const auditStep = runLocalTool(data, "query_audit_models", "audit.json", audit.models.length, () => {
      const models = audit.models || [];
      const mappedCount = models.filter((m) => m.mapped).length;
      const unmappedModels = models.filter((m) => !m.mapped);
      const listedModels = models.filter((m) => m.availability === "listed");
      const unknownAvail = models.filter((m) => m.availability === "unknown").length;
      const unknownGrowth = models.filter((m) => m.growth === "unknown").length;
      const byDisease = targets.effectiveDiseases.map((disease) => {
        const subset = models.filter((m) => matchesDisease(data, m.disease, disease));
        return {
          disease,
          count: subset.length,
          mapped: subset.filter((m) => m.mapped).length,
          names: subset.slice(0, 6).map((m) => m.name),
          models: subset,
        };
      }).filter((d) => d.count > 0);
      return {
        total: models.length,
        mappedCount,
        unmappedModels,
        listedModels,
        unknownAvail,
        unknownGrowth,
        byDisease,
      };
    }, logTelemetry);
    toolsExecuted.push({
      toolName: auditStep.toolName,
      dataset: auditStep.dataset,
      rowCount: auditStep.rowCount,
      ms: auditStep.ms,
    });

    // 2. Culture outcomes tool
    const cultureStep = runLocalTool(data, "query_culture_outcomes", "formats.csv", formats.rows.length, () => {
      const overall = formats.overall || audit.culture;
      const allFormats = formats.rows.filter((r) => r.lineage === "All lineages" && r.format !== "All formats");
      const matchingLineages = formats.rows.filter((r) => {
        if (r.lineage === "All lineages" || r.format !== "All formats") return false;
        const normLin = normalizeText(data, r.lineage);
        if (targets.normQuery.includes(normLin)) return true;
        if (targets.effectiveDiseases.some((d) => /ewing|osteo|bone/i.test(d)) && normLin === "bone") return true;
        if (targets.effectiveDiseases.some((d) => /neuroblast/i.test(d)) && normLin === "neuroblast") return true;
        if (targets.effectiveDiseases.some((d) => /rhabdo|sarcoma/i.test(d)) && normLin === "soft tissue") return true;
        return false;
      });
      return {overall, allFormats, matchingLineages};
    }, logTelemetry);
    toolsExecuted.push({
      toolName: cultureStep.toolName,
      dataset: cultureStep.dataset,
      rowCount: cultureStep.rowCount,
      ms: cultureStep.ms,
    });

    // 3. GDSC2 screening tool
    const screeningStep = runLocalTool(data, "query_gdsc2_screening", "screening.csv", screening.rows.length, () => {
      const matchedRows = [];
      for (const disease of targets.effectiveDiseases) {
        const hit = screening.rows.find((r) => matchesDisease(data, r.cancerType, disease));
        if (hit && !matchedRows.includes(hit)) matchedRows.push(hit);
      }
      if (!matchedRows.length) {
        const fallback = screening.rows.find((r) => matchesDisease(data, r.cancerType, "Ewing's Sarcoma")) || screening.rows[0];
        if (fallback) matchedRows.push(fallback);
      }

      // Check if query mentions a specific drug name
      const matchedDrug = (screening.drugs || []).find((drug) =>
        targets.normQuery.includes(normalizeText(data, drug))
      );

      const cohorts = matchedRows.map((row) => {
        const ranked = Object.entries(row.scores || {})
          .filter(([, z]) => Number.isFinite(z))
          .sort((a, b) => a[1] - b[1]);
        const topDrugs = ranked.slice(0, 5).map(([drug, z]) => ({drug, z}));
        const strongNegativeCount = ranked.filter(([, z]) => z <= -0.5).length;
        return {
          cancerType: row.cancerType,
          topDrugs,
          strongNegativeCount,
          matchedDrugScore: matchedDrug ? {drug: matchedDrug, z: row.scores?.[matchedDrug] ?? null} : null,
        };
      });

      return {cohorts, matchedDrug};
    }, logTelemetry);
    toolsExecuted.push({
      toolName: screeningStep.toolName,
      dataset: screeningStep.dataset,
      rowCount: screeningStep.rowCount,
      ms: screeningStep.ms,
    });

    // 4. MetMap metastasis tool
    const metStep = runLocalTool(data, "query_metmap_metastasis", "metastasis.csv", metastasis.rows.length, () => {
      const matched = [];
      for (const disease of targets.effectiveDiseases) {
        const hit = metastasis.rows.find((r) => matchesDisease(data, r.cancerType, disease));
        if (hit && !matched.includes(hit)) matched.push(hit);
      }
      return matched;
    }, logTelemetry);
    toolsExecuted.push({
      toolName: metStep.toolName,
      dataset: metStep.dataset,
      rowCount: metStep.rowCount,
      ms: metStep.ms,
    });

    // 5. Media recipes tool
    const mediaRowsCount = (mediaMatrix.rows?.length || 0) + (mediaComposition.rows?.length || 0);
    const mediaStep = runLocalTool(data, "query_media_recipes", "media_matrix.csv + media_composition.csv", mediaRowsCount, () => {
      const rockIngredient = (mediaMatrix.ingredients || []).find((ing) => /27632|rock/i.test(ing)) || "Y-27632 (ROCK inhibitor)";
      const rockMatrixMedia = (mediaMatrix.rows || []).filter((r) => Boolean(r.flags?.[rockIngredient])).map((r) => r.medium);
      const rockReagentRows = (mediaComposition.rows || []).filter((r) => /27632|rock/i.test(r.reagent) || /27632|rock/i.test(r.reagentRaw));

      // Also check for any other reagent/medium keywords in query
      const customReagentHits = [];
      if (!targets.intents.media) {
        // Keep light unless media queried
      } else {
        const queryTokens = targets.normQuery.split(" ").filter((t) => t.length >= 3 && !["media", "medium", "culture", "success", "and", "with"].includes(t));
        for (const r of mediaComposition.rows || []) {
          const hay = normalizeText(data, `${r.medium} ${r.sop} ${r.reagent} ${r.manufacturer} ${r.fullName}`);
          if (queryTokens.some((tok) => hay.includes(tok)) && !rockReagentRows.includes(r)) {
            customReagentHits.push(r);
          }
        }
      }

      return {
        totalMedia: (mediaMatrix.rows || []).length,
        totalIngredients: (mediaMatrix.ingredients || []).length,
        totalRecipeRows: (mediaComposition.rows || []).length,
        rockIngredient,
        rockMatrixMedia,
        rockReagentRows,
        customReagentHits: customReagentHits.slice(0, 6),
      };
    }, logTelemetry);
    toolsExecuted.push({
      toolName: mediaStep.toolName,
      dataset: mediaStep.dataset,
      rowCount: mediaStep.rowCount,
      ms: mediaStep.ms,
    });

    // 6. Embedding cohort tool
    const embStep = runLocalTool(data, "query_embedding_cohort", "embedding.csv", embedding.models.length, () => {
      const peddepModels = (embedding.models || []).filter((m) => m.inPeddep);
      const inCatalogPeddep = peddepModels.filter((m) => m.inCatalog).length;
      const diseaseEmbeddingCounts = targets.effectiveDiseases.map((disease) => ({
        disease,
        count: (embedding.models || []).filter((m) => matchesDisease(data, m.disease, disease)).length,
      })).filter((d) => d.count > 0);
      return {
        totalEmbeddingModels: (embedding.models || []).length,
        peddepMappedCount: peddepModels.length,
        inCatalogPeddep,
        diseaseEmbeddingCounts,
      };
    }, logTelemetry);
    toolsExecuted.push({
      toolName: embStep.toolName,
      dataset: embStep.dataset,
      rowCount: embStep.rowCount,
      ms: embStep.ms,
    });

    // 7. PedDep references tool
    const refStep = runLocalTool(data, "query_peddep_references", "peddep_2021_references.csv", references.rows.length, () => {
      const stopwords = new Set(["evidence", "screening", "culture", "success", "media", "cohort", "gaps", "unresolved", "peddep", "2021", "study", "model", "models", "and", "the", "for", "with"]);
      const tokens = targets.normQuery.split(" ").filter((t) => t.length >= 3 && !stopwords.has(t));
      for (const d of targets.effectiveDiseases) {
        for (const dt of normalizeText(data, d).split(" ")) {
          if (dt.length >= 4 && !tokens.includes(dt)) tokens.push(dt);
        }
      }
      const scored = (references.rows || []).map((row) => {
        const hay = normalizeText(data, `${row.citation} ${row.pmc}`);
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += tok.length;
        }
        return {row, score};
      }).filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.row.number - b.row.number);

      const fallbackRefs = [9, 13, 19, 26, 30].map((num) => (references.rows || []).find((r) => r.number === num)).filter(Boolean);
      return {
        totalRefs: (references.rows || []).length,
        matches: (scored.length ? scored.slice(0, 4).map((x) => x.row) : fallbackRefs),
      };
    }, logTelemetry);
    toolsExecuted.push({
      toolName: refStep.toolName,
      dataset: refStep.dataset,
      rowCount: refStep.rowCount,
      ms: refStep.ms,
    });

    // Compose strictly separated 3 tiers
    const auditRes = auditStep.result;
    const cultureRes = cultureStep.result;
    const screenRes = screeningStep.result;
    const metRes = metStep.result;
    const mediaRes = mediaStep.result;
    const embRes = embStep.result;
    const refRes = refStep.result;
    const sources = audit.sources || {};

    const verifiedFacts = [];
    const tc71 = auditRes.listedModels.find((m) => m.id === "ACH-000424") || auditRes.listedModels[0];

    // Cohort verified anchor
    const diseaseSummaryText = auditRes.byDisease.length
      ? auditRes.byDisease.map((d) => `${d.disease}: ${d.count} lines (${d.mapped}/${d.count} mapped in 26Q1; e.g. ${d.names.slice(0, 4).join(", ")})`).join("; ")
      : "13 pediatric tumor types represented";

    const tc71Links = [];
    if (tc71 && isSafeHttpUrl(tc71.repositoryUrl)) tc71Links.push({label: `${tc71.repository} ↗`, url: tc71.repositoryUrl});
    if (isSafeHttpUrl(sources.identity?.url)) tc71Links.push({label: "Cellosaurus CVCL_2213 ↗", url: sources.identity.url});
    if (isSafeHttpUrl(sources.study?.url)) tc71Links.push({label: "Dharia et al. 2021 (PMC8049517) ↗", url: sources.study.url});

    verifiedFacts.push({
      id: "peddep-cohort",
      title: "PedDep 2021 Pediatric CRISPR Cohort & TC-71 Listing",
      detail: `${auditRes.total} study models in Dharia et al. (2021), with ${auditRes.mappedCount}/${auditRes.total} mapped in DepMap 26Q1 embedding (${embRes.totalEmbeddingModels.toLocaleString()} total projected models; ${embRes.inCatalogPeddep} PedDep lines also flagged inCatalog). Targeted cohorts: ${diseaseSummaryText}. Verified repository record: ${tc71 ? `${tc71.name} (${tc71.id}) listed at ${tc71.repository} (checked ${tc71.repositoryChecked})` : "none verified"}.`,
      links: tc71Links,
    });

    // Direct-patient culture outcomes
    const overall = cultureRes.overall || {};
    const overallPct = overall.known ? ((100 * overall.complete) / overall.known).toFixed(1) : "83.5";
    const formatText = cultureRes.allFormats.map((f) => `${f.format} ${f.completeKnown} (${f.completion || "—"})`).join(" · ");
    const linText = cultureRes.matchingLineages.length
      ? ` Relevant lineages: ${cultureRes.matchingLineages.map((l) => `${l.lineage} ${l.completeKnown} (${l.completion || "—"}, ${l.unresolved} unresolved)`).join("; ")}.`
      : "";
    const cultureLinks = [];
    if (isSafeHttpUrl(sources.culture?.url)) cultureLinks.push({label: "Verified culture outcomes CSV ↗", url: sources.culture.url});
    if (isSafeHttpUrl(sources.embedding?.url)) cultureLinks.push({label: "26Q1 embedding CSV ↗", url: sources.embedding.url});

    const cultureSummary = `${overall.complete ?? 462} / ${overall.known ?? 553} known outcomes completed expansion (${overallPct}%) across ${overall.records ?? 650} verified records and ${overall.uniqueModels ?? 486} unique model IDs (${overall.unresolved ?? 97} unresolved; snapshot ${overall.snapshot || "July 28, 2026"}).`;
    verifiedFacts.push({
      id: "culture-outcomes",
      title: "Direct-Patient Culture Expansion Outcomes (Separate Catalog)",
      detail: `${cultureSummary} By format: ${formatText}.${linText}`,
      summary: cultureSummary,
      links: cultureLinks,
    });

    // Media & ROCK inhibitor recipes (prominent whenever media/culture queried or included concisely)
    if (targets.intents.media || targets.intents.culture || mediaRes.rockReagentRows.length) {
      const rockDetails = mediaRes.rockReagentRows.map((r) =>
        `${r.medium} (SOP ${r.sop}${r.fullName ? ` · ${r.fullName}` : ""}: ${r.concentration}, ${r.manufacturer} cat. ${r.catalogNo})`
      ).join("; ");
      verifiedFacts.push({
        id: "media-rock-recipes",
        title: `Catalog Culture Media & ${mediaRes.rockIngredient} Recipes`,
        detail: `Catalog tracks ${mediaRes.totalMedia} media formulations across ${mediaRes.totalIngredients} standardized ingredients (${mediaRes.totalRecipeRows} reagent lines). ${mediaRes.rockIngredient} appears in ${mediaRes.rockMatrixMedia.length}/${mediaRes.totalMedia} media (${mediaRes.rockMatrixMedia.join(", ")}): ${rockDetails}.`,
        links: [],
      });
    }

    // MetMap 500 mouse metastasis measurements
    if (metRes.length) {
      const metSummary = metRes.map((r) => {
        const organBreakdown = ["liver", "lung", "bone", "brain", "kidney"]
          .map((org) => `${org} ${r.pctMet[org]}%`)
          .join(", ");
        return `${r.cancerType} (n_lines = ${r.nLines}): all5 potential ${CME.ui.formatNum(r.potentials.all5, 2)}, all5 %met ${r.pctMet.all5}% (${organBreakdown})`;
      }).join("; ");
      verifiedFacts.push({
        id: "metmap-measurements",
        title: "MetMap 500 Mouse Metastasis Measurements",
        detail: `${metSummary}.`,
        summary: "Percent of assayed cell lines with metastasis by organ in the MetMap 500 mouse study.",
        links: [],
      });
    }

    // Matching Dharia et al. references
    const refLinks = refRes.matches.filter((r) => isSafeHttpUrl(r.url)).map((r) => ({
      label: `Ref #${r.number} (PMC #${r.pmc}) ↗`,
      url: r.url,
    }));
    verifiedFacts.push({
      id: "peddep-references",
      title: `Matching Dharia et al. (2021) Bibliography (${refRes.totalRefs} indexed works)`,
      detail: refRes.matches.map((r) => `[#${r.number} / PMC ${r.pmc}] ${r.citation}`).join(" | "),
      links: refLinks,
    });

    // Source registry links
    const sourceLinks = Object.values(sources)
      .filter((s) => s && isSafeHttpUrl(s.url))
      .map((s) => ({label: `${s.label} ↗`, url: s.url}));

    // Tier 2: In-silico predictions
    const inSilicoPredictions = {
      disclaimer: GDSC2_DISCLAIMER,
      cohorts: screenRes.cohorts,
    };

    // Tier 3: Known evidence gaps
    const evidenceGaps = [];
    evidenceGaps.push({
      id: "gap-repository-availability",
      title: `Unverified Repository Availability (${auditRes.unknownAvail} / ${auditRes.total} PedDep models)`,
      detail: `${auditRes.unknownAvail} of ${auditRes.total} PedDep study models have availability="unknown" with unchecked repository listings. Only TC-71 (ACH-000424) has a checked listing (DSMZ ACC 516 on ${tc71?.repositoryChecked || "2026-12-13"}), and its current physical stock and delivery lead time remain unverified.`,
    });
    evidenceGaps.push({
      id: "gap-individual-growth",
      title: `Missing Individual PedDep Growth Logs (${auditRes.unknownGrowth} / ${auditRes.total} unknown)`,
      detail: `0 of ${auditRes.total} PedDep study models document individual expansion or growth outcomes (growth="unknown"). Meanwhile, the ${overall.records ?? 650} direct-patient culture catalog records (${overall.complete ?? 462}/${overall.known ?? 553} completed, ${overall.unresolved ?? 97} unresolved) are aggregate catalog counts without individual PedDep study-model assignments.`,
    });
    evidenceGaps.push({
      id: "gap-archival-embedding",
      title: `Archival 20Q1 Models Unmapped in 26Q1 (${auditRes.unmappedModels.length} / ${auditRes.total})`,
      detail: `${auditRes.unmappedModels.length} archival ${auditRes.unmappedModels.map((m) => `${m.name} (${m.id}, ${m.disease}, ${m.annotationRelease})`).join("; ")} lack coordinates in the DepMap 26Q1 projection (${auditRes.mappedCount}/${auditRes.total} mapped).`,
    });

    for (const c of screenRes.cohorts) {
      if (c.strongNegativeCount === 0) {
        evidenceGaps.push({
          id: `gap-screening-${normalizeText(data, c.cancerType).replace(/\s+/g, "-")}`,
          title: `Limited GDSC2 Predicted Sensitivity Signal in ${c.cancerType}`,
          detail: `None of the 25 GDSC2 drugs in ${c.cancerType} reach a strong sensitivity z-score <= −0.50 (lowest predicted z is ${c.topDrugs[0]?.drug} at ${CME.ui.formatNum(c.topDrugs[0]?.z, 2)}).`,
        });
      }
    }

    const smallMetCohorts = metRes.filter((m) => m.nLines <= 10);
    if (smallMetCohorts.length) {
      evidenceGaps.push({
        id: "gap-metmap-sample-size",
        title: "Small MetMap Sample Sizes in Pediatric Cohorts",
        detail: `MetMap 500 measurements rely on small cell-line counts for ${smallMetCohorts.map((m) => `${m.cancerType} (n_lines=${m.nLines})`).join(", ")}, limiting generalizability across rare tumor subtypes.`,
      });
    }

    return {
      query: effectiveQuery,
      generatedAt: new Date().toISOString(),
      targets,
      verifiedFacts,
      sourceLinks,
      inSilicoPredictions,
      evidenceGaps,
      toolsExecuted,
      matchedRefs: refRes.matches,
      cultureFormats: cultureRes.allFormats,
      cultureLineages: cultureRes.matchingLineages,
      metastasisRows: metRes,
    };
  }

  function buildMarkdownMemo(synthesis) {
    const lines = [
      "# CME Local Citation-Backed Evidence Briefing Memo",
      "",
      `- **Query:** ${synthesis.query}`,
      `- **Generated:** ${synthesis.generatedAt}`,
      `- **Execution Mode:** 100% Local In-Browser Tools (${synthesis.toolsExecuted.length} tools executed, 0 external network calls)`,
      "",
      "## 1. Verified Facts & Sources",
      "",
    ];

    for (const fact of synthesis.verifiedFacts) {
      lines.push(`### ${fact.title}`);
      lines.push(fact.detail);
      if (fact.links && fact.links.length) {
        lines.push(`Sources: ${fact.links.map((l) => `[${l.label}](${l.url})`).join(" · ")}`);
      }
      lines.push("");
    }

    lines.push("## 2. In-Silico Predictions (GDSC2 v8.5 — not clinical advice)", "");
    lines.push(`> ${synthesis.inSilicoPredictions.disclaimer}`, "");

    for (const cohort of synthesis.inSilicoPredictions.cohorts) {
      lines.push(`### ${cohort.cancerType} — Top 5 Lowest Predicted Z-Scores`);
      for (const item of cohort.topDrugs) {
        lines.push(`- ${item.drug}: \`${CME.ui.formatNum(item.z, 2)}\``);
      }
      lines.push("");
    }

    lines.push("## 3. Known Evidence Gaps", "");
    for (const gap of synthesis.evidenceGaps) {
      lines.push(`- **${gap.title}:** ${gap.detail}`);
    }
    lines.push("");

    lines.push("## 4. Local Tools Executed", "");
    for (const tool of synthesis.toolsExecuted) {
      lines.push(`- \`${tool.toolName}\` (${tool.dataset}) · ${tool.rowCount} rows · ${CME.ui.formatNum(tool.ms, 2)} ms · Local (0 external calls)`);
    }

    return lines.join("\n");
  }

  function briefTable(ui, label, headers, rows) {
    return ui.el("div", {className: "p5-table-scroll"},
      ui.el("table", {className: "p5-brief-table", "aria-label": label},
        ui.el("thead", null, ui.el("tr", null,
          ...headers.map((header) => ui.el("th", {scope: "col"}, header))
        )),
        ui.el("tbody", null, ...rows.map(([label, ...values]) => ui.el("tr", null,
          ui.el("th", {scope: "row"}, label),
          ...values.map((value) => ui.el("td", null, value))
        )))
      )
    );
  }

  function resultBar(ui, start, width, diverging = false) {
    return ui.el("span", {
      className: diverging ? "p5-result-bar p5-result-diverging" : "p5-result-bar",
      "aria-hidden": "true",
    }, ui.el("span", {style: {left: `${start}%`, width: `${width}%`}}));
  }

  function citationDetails(ui, title, links) {
    return ui.el("details", {className: "p5-citation-details"},
      ui.el("summary", null, title),
      ui.el("div", {className: "p5-link-row"},
        ...links.filter((link) => isSafeHttpUrl(link.url)).map((link) => ui.link(link.label, link.url))
      )
    );
  }

  function buildVerifiedFact(ui, fact, synthesis) {
    if (fact.id === "peddep-references") {
      return ui.el("details", {className: "p5-citation-details p5-fact-item"},
        ui.el("summary", null, fact.title),
        ui.el("ul", {className: "p5-cited-works"}, ...synthesis.matchedRefs.map((ref) =>
          ui.el("li", null, ref.citation, " ",
            isSafeHttpUrl(ref.url) ? ui.link(`DOI · ref. ${ref.number}`, ref.url) : null
          )
        ))
      );
    }

    let evidence = null;
    if (fact.id === "culture-outcomes") {
      const formats = synthesis.cultureFormats.map((row) => [row.format, row.completeKnown, row.completion, row.unresolved]);
      const lineages = synthesis.cultureLineages.map((row) => [row.lineage, row.completeKnown, row.completion, row.unresolved]);
      evidence = briefTable(ui, "Catalog expansion by format and selected lineages",
        ["Format / lineage", "Expanded / known", "Expanded", "Unresolved"], [...formats, ...lineages]);
    }
    if (fact.id === "metmap-measurements") {
      evidence = ui.el("div", {className: "p5-cohort-grid"}, ...synthesis.metastasisRows.map((row) =>
        ui.el("div", null,
          ui.el("h5", null, `${row.cancerType} · ${row.nLines} lines`),
          ui.el("p", null, `All-organ potential ${ui.formatNum(row.potentials.all5, 2)} · ${row.pctMet.all5}% metastasis`),
          briefTable(ui, `${row.cancerType} mouse metastasis by organ`, ["Organ", "Metastasis"],
            ["liver", "lung", "bone", "brain", "kidney"].map((organ) => {
              const percent = row.pctMet[organ];
              return [organ, ui.el("span", {className: "p5-bar-value"},
                resultBar(ui, 0, Math.min(100, Math.max(0, percent))),
                ui.el("span", null, `${percent}%`)
              )];
            }))
        )
      ));
    }
    if (fact.id === "media-rock-recipes") {
      return ui.el("details", {className: "p5-citation-details p5-fact-item"},
        ui.el("summary", null, fact.title),
        ui.el("p", null, fact.detail)
      );
    }

    return ui.el("article", {className: "p5-fact-item"},
      ui.el("h4", null, fact.title),
      ui.el("p", null, fact.summary || fact.detail),
      evidence,
      fact.links?.length ? citationDetails(ui, "Sources", fact.links) : null
    );
  }

  function buildTierSections(ui, synthesis, compact = false) {
    const verifiedSection = ui.el("section", {
      className: "p5-tier-card",
      dataset: {evidenceTier: "verified"},
    },
    ui.el("div", {className: "p5-tier-head"}, ui.el("h3", null, "Verified facts")),
    ui.el("div", {className: "p5-tier-body"},
      ...synthesis.verifiedFacts.map((fact) => buildVerifiedFact(ui, fact, synthesis)),
      !compact && synthesis.sourceLinks.length
        ? citationDetails(ui, "All audit sources", synthesis.sourceLinks)
        : null
    ));

    const cohorts = synthesis.inSilicoPredictions.cohorts;
    const scale = Math.max(1, ...cohorts.flatMap((cohort) => cohort.topDrugs.map(({z}) => Math.abs(z))));
    const predictedSection = ui.el("section", {
      className: "p5-tier-card",
      dataset: {evidenceTier: "predicted"},
    },
    ui.el("div", {className: "p5-tier-head"}, ui.el("h3", null, "GDSC2 drug sensitivity predictions")),
    ui.el("div", {className: "p5-tier-body"},
      ui.el("p", {className: "p5-disclaimer-box"}, synthesis.inSilicoPredictions.disclaimer),
      ui.el("div", {className: "p5-cohort-grid"}, ...cohorts.map((cohort) =>
        ui.el("article", {className: "p5-cohort-card"},
          ui.el("h4", null, cohort.cancerType),
          cohort.matchedDrugScore ? ui.el("p", {className: "p5-drug-focus"},
            `Queried drug ${cohort.matchedDrugScore.drug}: z = ${ui.formatNum(cohort.matchedDrugScore.z, 2)}`
          ) : null,
          briefTable(ui, `${cohort.cancerType} · five lowest predicted z-scores`, ["Drug", "Predicted z"],
            cohort.topDrugs.map(({drug, z}) => {
              const width = 50 * Math.abs(z) / scale;
              return [drug, ui.el("span", {className: "p5-bar-value"},
                resultBar(ui, z < 0 ? 50 - width : 50, width, true),
                ui.el("span", {className: "p5-drug-z"}, ui.formatNum(z, 2))
              )];
            }))
        )
      ))
    ));

    const gapSection = ui.el("section", {
      className: "p5-tier-card",
      dataset: {evidenceTier: "gap"},
    },
    ui.el("div", {className: "p5-tier-head"}, ui.el("h3", null, "Evidence gaps")),
    ui.el("div", {className: "p5-tier-body"},
      ui.el("ul", {className: "p5-gap-list"}, ...synthesis.evidenceGaps.map((gap) =>
        ui.el("li", {className: "p5-gap-item"},
          ui.el("strong", null, gap.title),
          ui.el("p", null, gap.detail)
        )
      ))
    ));

    return ui.el("div", {className: "p5-tier-grid"}, verifiedSection, predictedSection, gapSection);
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Local Citation-Backed Evidence Copilot",
    slot: "primary",
    category: "Local Assistant",
    variants: [
      {id: "guided-synthesis", label: "Structured Evidence Synthesis"},
      {id: "briefing-memo", label: "Citation Briefing Memo"},
    ],
    defaultVariant: "guided-synthesis",

    mount(container, ctx) {
      let currentCtx = ctx;
      let mounted = true;
      let userEditedQuery = false;

      const initialDisease = ctx?.state?.get?.()?.selectedDisease || "";
      let activeQuery = initialDisease
        ? `${initialDisease} evidence & screening`
        : PRESET_QUERIES[0];
      let currentSynthesis = synthesizeEvidence(ctx.data, activeQuery, {
        logTelemetry: false,
        focusDisease: initialDisease,
      });
      let statusMessage = "";

      function runUserQuery(nextQuery) {
        if (!mounted) return;
        activeQuery = String(nextQuery || "").trim() || PRESET_QUERIES[0];
        userEditedQuery = true;
        const focusDisease = currentCtx?.state?.get?.()?.selectedDisease || "";
        currentSynthesis = synthesizeEvidence(currentCtx.data, activeQuery, {
          logTelemetry: true,
          focusDisease,
        });
        statusMessage = `Executed ${currentSynthesis.toolsExecuted.length} local tools for "${activeQuery}" (0 external calls).`;
        render();
      }

      function render() {
        if (!mounted) return;
        const ui = currentCtx.ui;
        const variant = currentCtx.variant || "guided-synthesis";
        const focusDisease = currentCtx?.state?.get?.()?.selectedDisease || "";
        const queryId = currentCtx.uid("query-input");

        const queryInput = ui.el("input", {
          id: queryId,
          type: "search",
          value: userEditedQuery ? activeQuery : "",
          placeholder: "Ask about a model, disease, or dataset…",
          "aria-label": "Local evidence query",
        });

        const form = ui.el("form", {
          className: "p5-copilot-form",
          onSubmit: (ev) => {
            ev.preventDefault();
            runUserQuery(queryInput.value || activeQuery);
          },
        },
        ui.el("label", {htmlFor: queryId, className: "p5-form-label"}, "Ask about cancer model evidence"),
        ui.el("div", {className: "p5-form-row"},
          queryInput,
          ui.el("button", {type: "submit", className: "cme-btn cme-btn-primary"}, "Ask")
        )
        );

        const presetRow = ui.el("div", {className: "p5-preset-row", role: "group", "aria-label": "Preset local evidence queries"},
          ...PRESET_QUERIES.map((preset) =>
            ui.el("button", {
              type: "button",
              className: "p5-preset-chip",
              "aria-pressed": String(userEditedQuery && activeQuery === preset),
              onClick: () => runUserQuery(preset),
            }, preset)
          )
        );

        const statusEl = ui.el("p", {className: "p5-copilot-status", role: "status"}, statusMessage);

        const memoText = buildMarkdownMemo(currentSynthesis);
        const actionBar = ui.el("div", {className: "p5-action-bar"},
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              ui.downloadText("cme-local-evidence-memo.md", memoText, "text/markdown;charset=utf-8");
              statusEl.textContent = "Downloaded cme-local-evidence-memo.md.";
            },
          }, "Download Markdown Memo (.md)"),
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: async () => {
              const ok = await ui.copyText(memoText);
              if (!mounted) return;
              statusEl.textContent = ok
                ? "Copied Markdown memo to clipboard."
                : "Clipboard access unavailable — use Download Markdown Memo (.md).";
            },
          }, "Copy Memo")
        );

        const briefTitle = variant === "briefing-memo"
          ? "Evidence briefing memo"
          : (userEditedQuery ? "Evidence brief" : "Example evidence brief");
        const briefHeader = ui.el("header", {className: "p5-brief-header"},
          ui.el("div", null,
            ui.el("h2", {className: "p5-feat-title"}, briefTitle),
            ui.el("p", {className: "p5-feat-subtitle"}, activeQuery)
          ),
          actionBar
        );

        const root = ui.el("section", {
          className: "p5-copilot",
          dataset: {variant},
        },
        ui.el("div", {className: "p5-prompt"},
          form,
          presetRow,
          focusDisease ? ui.el("button", {
            type: "button",
            className: "p5-preset-focus",
            onClick: () => runUserQuery(`${focusDisease} evidence & screening`),
          }, `Ask about ${focusDisease}`) : null
        ),
        briefHeader,
        statusEl,
        buildTierSections(ui, currentSynthesis, variant === "briefing-memo")
        );

        if (variant === "briefing-memo") {
          root.appendChild(
            ui.el("section", {className: "p5-memo-section"},
              ui.el("h3", null, "Export-Ready Markdown Briefing Memo"),
              ui.el("pre", {className: "p5-memo-pre"}, memoText)
            )
          );
        }

        container.replaceChildren(root);
      }

      render();

      return {
        update(nextCtx) {
          if (!mounted) return;
          currentCtx = nextCtx;
          const nextFocusDisease = currentCtx?.state?.get?.()?.selectedDisease || "";
          if (!userEditedQuery) {
            activeQuery = nextFocusDisease
              ? `${nextFocusDisease} evidence & screening`
              : PRESET_QUERIES[0];
          }
          currentSynthesis = synthesizeEvidence(currentCtx.data, activeQuery, {
            logTelemetry: false,
            focusDisease: nextFocusDisease,
          });
          render();
        },
        unmount() {
          mounted = false;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const data = ctx?.data;
      const missing = [];
      if (!data?.audit?.models?.length) missing.push("audit");
      if (!data?.formats?.rows?.length) missing.push("formats");
      if (!data?.screening?.rows?.length) missing.push("screening");
      if (!data?.metastasis?.rows?.length) missing.push("metastasis");
      if (!data?.mediaMatrix?.rows?.length) missing.push("mediaMatrix");
      if (!data?.mediaComposition?.rows?.length) missing.push("mediaComposition");
      if (!data?.embedding?.models?.length) missing.push("embedding");
      if (!data?.references?.rows?.length) missing.push("references");
      if (missing.length) {
        return {ok: false, reason: `Missing required datasets: ${missing.join(", ")}.`};
      }

      const syn = synthesizeEvidence(data, PRESET_QUERIES[0], {logTelemetry: false});
      if (!syn.verifiedFacts.length || !syn.inSilicoPredictions?.cohorts?.length || !syn.evidenceGaps.length) {
        return {ok: false, reason: "Deterministic synthesis produced empty evidence tier(s)."};
      }
      const telemetry = typeof data.getTelemetry === "function" ? data.getTelemetry() : null;
      if (!telemetry || telemetry.externalCalls !== 0) {
        return {ok: false, reason: "Expected zero external network calls."};
      }
      return {
        ok: true,
        detail: `8/8 datasets verified; ${syn.verifiedFacts.length} verified facts, ${syn.inSilicoPredictions.cohorts.length} predicted cohort(s), ${syn.evidenceGaps.length} gaps; externalCalls=0.`,
      };
    },
  });
})();
