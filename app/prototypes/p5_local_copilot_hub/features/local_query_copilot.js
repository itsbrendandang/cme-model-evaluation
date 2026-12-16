(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before local_query_copilot.js.");

  const FEATURE_ID = "p5-local-query-copilot";
  const PRESET_QUERIES = [
    "What do we know about Ewing sarcoma and the TC-71 cell line?",
    "Which nutrient liquids (culture media) contain a ROCK inhibitor?",
    "How do neuroblastoma and osteosarcoma compare on predicted drug scores?",
    "What is still unknown about the study cell lines?",
  ];
  // docs/SCREENING.md: a predicted z-score below -1 counts as a predicted hit.
  const HIT_Z = -1;
  const ORGANS = ["brain", "lung", "liver", "bone", "kidney"];
  const TIER_LABELS = {verified: "Verified", predicted: "Estimate", gap: "Not known"};
  const TIER_TOOLTIPS = {
    verified: "Measured in the lab or recorded in a public research source.",
    predicted: "Estimated by a computer model, not tested in the lab or in patients.",
    gap: "Missing or not checked yet in the public data.",
  };
  const FORMAT_LABELS = {
    Adherent: "Attached to a surface (Adherent)",
    Organoid: "3D mini-tumor cluster (Organoid)",
    Spheroid: "3D ball of cells (Spheroid)",
    Suspension: "Cells floating in liquid (Suspension)",
    Mixed: "Mix of growth styles (Mixed)",
  };
  const SOURCE_LABELS = {
    study: "PedDep 2021 childhood-cancer CRISPR study (Dharia et al., 2021)",
    cohort: "Published list of 82 childhood-cancer cell lines (DepMap 20Q1)",
    embedding: "Cancer cell-line map data (DepMap 26Q1)",
    culture: "Patient-sample lab growth records (separate catalog)",
    repository: "Public cell-bank listing for TC-71 (DSMZ ACC 516)",
    identity: "Public cell-line ID record for TC-71 (Cellosaurus CVCL_2213)",
  };
  const formatCultureLabel = (format) => FORMAT_LABELS[format] || format;
  const GDSC2_DISCLAIMER =
    "Each predicted drug score (z-score) is a computer estimate of how strongly a drug would affect this cancer's cells in a lab dish compared with a typical cancer cell line. " +
    "Lower (more negative) numbers mean a stronger predicted effect, and a score below −1 counts as a predicted hit. " +
    "These estimates come from a computer model trained on earlier lab-dish drug tests (GDSC2, release 8.5). " +
    "They have not been tested in the lab on these models or in patients, and they are not medical advice.";

  // Words too common in questions or disease names to identify a cancer type or a paper on their own.
  const GENERIC_WORDS = new Set([
    "carcinoma", "sarcoma", "sarcomas", "cancer", "cancers", "tumor", "tumors", "other", "solid", "blood",
    "cell", "cells", "type", "adult", "diffuse", "gland", "small", "grade", "high", "spindle", "tract",
    "cavity", "neck", "head", "lung", "germ",
  ]);
  const QUESTION_WORDS = new Set([
    "what", "which", "where", "when", "about", "know", "known", "does", "data", "show", "shows", "with",
    "from", "that", "this", "have", "there", "their", "they", "them", "were", "been", "being", "into",
    "than", "then", "also", "only", "still", "study", "studies", "line", "lines", "model", "models",
    "evidence", "screening", "culture", "cultures", "success", "media", "medium", "cohort", "gaps",
    "unresolved", "unknown", "peddep", "2021", "many", "much", "compare", "compared", "between",
    "predicted", "prediction", "predictions", "drug", "drugs", "response", "contain", "contains",
    "inhibitor", "tell", "more", "most", "least", "best", "these", "those", "your", "will", "would",
    "could", "should", "available", "work", "works", "grow", "grew",
  ]);
  // Audit lineage names -> lineage names used by the separate culture catalog.
  const CATALOG_LINEAGE = {
    "bone": "bone",
    "soft tissue": "soft tissue",
    "peripheral nervous system": "neuroblast",
    "cns brain": "brain or spinal cord",
    "central nervous system": "brain or spinal cord",
    "kidney": "kidney",
    "eye": "eye",
    "ovary fallopian tube": "ovary",
  };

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

  function findRow(data, rows, disease) {
    if (data && typeof data.findDiseaseRow === "function") return data.findDiseaseRow(rows, disease);
    return (rows || []).find((r) => matchesDisease(data, r.cancerType, disease)) || null;
  }

  // "Ewing Sarcoma" (study) and "Ewing's Sarcoma" (other tables) are the same cancer type.
  const sameDisease = (data, a, b) => singular(normalizeText(data, a)) === singular(normalizeText(data, b));
  const singular = (text) => text.replace(/\bewings\b/g, "ewing");
  const fmtZ = (z) => CME.ui.formatNum(z, 2);
  const fmtMicro = (text) => String(text || "").replaceAll("μ", "µ");
  const titleCase = (text) => String(text || "").replace(/^./, (c) => c.toUpperCase());

  function ordinal(n) {
    const tens = n % 100;
    if (tens >= 11 && tens <= 13) return `${n}th`;
    return `${n}${["th", "st", "nd", "rd"][n % 10] || "th"}`;
  }

  function joinList(items) {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  // True when the normalized question contains the name as whole words, also when the
  // user dropped the punctuation inside it ("TC71" for "TC-71").
  function mentions(normQuery, normName) {
    if (!normName) return false;
    if (` ${normQuery} `.includes(` ${normName} `)) return true;
    const compact = normName.replace(/ /g, "");
    if (compact.length < 4) return false;
    const words = normQuery.split(" ");
    for (let i = 0; i < words.length; i++) {
      let joined = "";
      for (let j = i; j < words.length && joined.length < compact.length; j++) {
        joined += words[j];
        if (joined === compact) return true;
      }
    }
    return false;
  }

  function modelAliases(data, model) {
    const full = normalizeText(data, model.name);
    const short = normalizeText(data, String(model.name || "").split(/[,[(]/)[0]);
    const first = full.split(" ")[0];
    const aliases = [full, short];
    if (first.length >= 4 && /\d/.test(first)) aliases.push(first);
    return aliases.filter((alias) => alias.length >= 3);
  }

  function detectTargets(data, queryText, focusDisease) {
    const normQuery = normalizeText(data, queryText);
    const auditModels = data?.audit?.models || [];
    const screeningRows = data?.screening?.rows || [];
    const metastasisRows = data?.metastasis?.rows || [];

    // One display name per cancer type; the study's own spelling wins over the other tables'.
    const displayByKey = new Map();
    const candidates = [
      ...auditModels.map((m) => m.disease),
      ...(data?.allDiseases || []),
      ...screeningRows.map((r) => r.cancerType),
      ...metastasisRows.map((r) => r.cancerType),
    ];
    for (const name of candidates) {
      const key = singular(normalizeText(data, name));
      if (key.length >= 4 && !displayByKey.has(key)) displayByKey.set(key, name);
    }

    const matchedDiseases = [];
    const seenKeys = new Set();
    // Longest names first, and each match is blanked out, so "Non-Small Cell Lung Carcinoma"
    // does not also count as "Small Cell Lung Carcinoma".
    let remaining = ` ${singular(normQuery)} `;
    for (const key of Array.from(displayByKey.keys()).sort((a, b) => b.length - a.length)) {
      if (!remaining.includes(` ${key} `)) continue;
      seenKeys.add(key);
      matchedDiseases.push(displayByKey.get(key));
      remaining = remaining.split(` ${key} `).join("  ");
    }

    const matchedModels = auditModels.filter((m) =>
      modelAliases(data, m).some((alias) => mentions(normQuery, alias)) ||
      mentions(normQuery, normalizeText(data, m.id))
    );
    for (const m of matchedModels) {
      const key = singular(normalizeText(data, m.disease));
      if (key && !seenKeys.has(key)) {
        seenKeys.add(key);
        matchedDiseases.push(m.disease);
      }
    }

    // A single distinctive word ("ewing", "leukemia") is enough when it belongs to one cancer type only.
    if (!matchedDiseases.length) {
      const owners = new Map();
      for (const key of displayByKey.keys()) {
        for (const word of key.split(" ")) {
          if (word.length < 5 || GENERIC_WORDS.has(word)) continue;
          if (!owners.has(word)) owners.set(word, new Set());
          owners.get(word).add(key);
        }
      }
      for (const word of singular(normQuery).split(" ")) {
        const keys = owners.get(word);
        if (!keys || keys.size !== 1) continue;
        const [key] = keys;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        matchedDiseases.push(displayByKey.get(key));
      }
    }

    const matchedDrugs = (data?.screening?.drugs || [])
      .filter((drug) => mentions(normQuery, normalizeText(data, drug)))
      .slice(0, 3);

    const focus = String(focusDisease || "").trim();
    let scope = "none";
    let effectiveDiseases = [];
    if (matchedDiseases.length) {
      scope = "question";
      effectiveDiseases = matchedDiseases.slice(0, 3);
    } else if (focus) {
      scope = "focus";
      effectiveDiseases = [focus];
    }

    const intents = {
      culture: /\b(culture[sd]?|format|formats|organoids?|spheroids?|adherent|suspension|expansion|expand(ed)?|grow(s|th|n)?|grew|catalog)\b/i.test(queryText),
      media: /\b(media|medium|rock|y-?27632|27632|reagents?|recipes?|ingredients?|sops?|tocris|enzo|ltim|mbm|m26)\b/i.test(queryText),
      screening: /\b(screen(s|ing)?|drugs?|gdsc2?|z-?scores?|sensitiv\w*|respon\w*|predict\w*|treat\w*)\b/i.test(queryText),
      // Tested on the question with cancer-type names removed, so "lung" in "Lung Carcinoma" does not count.
      metastasis: /\b(metasta\w*|metmap|spread\w*|organs?|brain|lung|liver|bone|kidney|mouse|mice)\b/i.test(remaining),
      gaps: /\b(gaps?|unresolved|unmapped|unknown|unverified|not known|archival|missing|20q1|availab\w*|repositor\w*|supplier|stock|order|obtain|audit)\b/i.test(queryText),
      refs: /\b(refs?|references?|citations?|papers?|publications?|literature|bibliography|dharia|doi|pmc)\b/i.test(queryText),
    };
    const hasTopic = Object.values(intents).some(Boolean);

    return {
      normQuery,
      restQuery: remaining.replace(/\s+/g, " ").trim(),
      matchedDiseases,
      matchedModels,
      matchedDrugs,
      effectiveDiseases,
      scope,
      focusDisease: focus,
      intents,
      recognised: scope === "question" || matchedDrugs.length > 0 || hasTopic,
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
    const logStep = (step) => toolsExecuted.push({
      toolName: step.toolName,
      dataset: step.dataset,
      rowCount: step.rowCount,
      ms: step.ms,
    });

    // 1. Study cell lines (audit)
    const auditStep = runLocalTool(data, "query_audit_models", "audit.json", audit.models.length, () => {
      const models = audit.models || [];
      const byDisease = targets.effectiveDiseases.map((disease) => {
        const subset = models.filter((m) => matchesDisease(data, m.disease, disease));
        return {
          disease,
          count: subset.length,
          mapped: subset.filter((m) => m.mapped).length,
          names: subset.slice(0, 4).map((m) => String(m.name).split(",")[0]),
          models: subset,
        };
      });
      return {
        total: models.length,
        mappedCount: models.filter((m) => m.mapped).length,
        unmappedModels: models.filter((m) => !m.mapped),
        listedModels: models.filter((m) => m.availability === "listed"),
        unknownAvail: models.filter((m) => m.availability === "unknown").length,
        unknownGrowth: models.filter((m) => m.growth === "unknown").length,
        byDisease,
      };
    }, logTelemetry);
    logStep(auditStep);

    // 2. Culture outcomes (separate direct-patient catalog)
    const cultureStep = runLocalTool(data, "query_culture_outcomes", "formats.csv", formats.rows.length, () => {
      const overall = formats.overall || audit.culture || null;
      const allFormats = formats.rows.filter((r) => r.lineage === "All lineages" && r.format !== "All formats");
      const wanted = new Set();
      for (const group of auditStep.result.byDisease) {
        for (const m of group.models) {
          const mapped = CATALOG_LINEAGE[normalizeText(data, m.lineage)];
          if (mapped) wanted.add(mapped);
        }
      }
      for (const disease of targets.effectiveDiseases) {
        if (/ewing|osteosarcoma/i.test(disease)) wanted.add("bone");
        if (/neuroblast/i.test(disease)) wanted.add("neuroblast");
        if (/rhabdomyo/i.test(disease)) wanted.add("soft tissue");
      }
      const matchingLineages = formats.rows.filter((r) => {
        if (r.lineage === "All lineages" || r.format !== "All formats") return false;
        const normLin = normalizeText(data, r.lineage);
        return wanted.has(normLin) || mentions(targets.normQuery, normLin);
      });
      const mentionedFormats = allFormats.filter((r) => {
        const normFormat = normalizeText(data, r.format);
        return mentions(targets.normQuery, normFormat) || mentions(targets.normQuery, `${normFormat}s`);
      });
      return {overall, allFormats, matchingLineages, mentionedFormats};
    }, logTelemetry);
    logStep(cultureStep);

    // 3. Predicted drug sensitivity (GDSC2-trained model)
    const screeningStep = runLocalTool(data, "query_gdsc2_screening", "screening.csv", screening.rows.length, () => {
      const drugCount = (screening.drugs || []).length;
      const cohorts = [];
      const missing = [];
      for (const disease of targets.effectiveDiseases) {
        const row = findRow(data, screening.rows, disease);
        if (!row) {
          missing.push(disease);
          continue;
        }
        if (cohorts.some((c) => c.tableName === row.cancerType)) continue;
        const ranked = Object.entries(row.scores || {})
          .filter(([, z]) => Number.isFinite(z))
          .sort((a, b) => a[1] - b[1]);
        cohorts.push({
          tableName: row.cancerType,
          cancerType: sameDisease(data, row.cancerType, disease) ? disease : row.cancerType,
          topDrugs: ranked.slice(0, 5).map(([drug, z]) => ({drug, z})),
          hitCount: ranked.filter(([, z]) => z < HIT_Z).length,
          drugCount: ranked.length,
          drugScores: targets.matchedDrugs.map((drug) => ({
            drug,
            z: row.scores?.[drug] ?? null,
            rank: ranked.findIndex(([name]) => name === drug) + 1,
          })).filter((item) => item.rank > 0),
        });
      }
      const drugAcross = targets.matchedDrugs.map((drug) => {
        const ranked = screening.rows
          .map((row) => ({cancerType: row.cancerType, z: row.scores?.[drug]}))
          .filter((item) => Number.isFinite(item.z))
          .sort((a, b) => a.z - b.z);
        return {drug, lowest: ranked.slice(0, 5), typeCount: ranked.length};
      });
      return {cohorts, missing, drugAcross, drugCount, typeCount: screening.rows.length};
    }, logTelemetry);
    logStep(screeningStep);

    // 4. MetMap 500 mouse metastasis measurements
    const metStep = runLocalTool(data, "query_metmap_metastasis", "metastasis.csv", metastasis.rows.length, () => {
      const rows = [];
      const missing = [];
      for (const disease of targets.effectiveDiseases) {
        const hit = findRow(data, metastasis.rows, disease);
        if (!hit) missing.push(disease);
        else if (!rows.some((r) => r.source === hit)) {
          rows.push({...hit, source: hit, cancerType: sameDisease(data, hit.cancerType, disease) ? disease : hit.cancerType});
        }
      }
      return {rows, missing};
    }, logTelemetry);
    logStep(metStep);

    // 5. Culture media recipes
    const mediaRowsCount = (mediaMatrix.rows?.length || 0) + (mediaComposition.rows?.length || 0);
    const mediaStep = runLocalTool(data, "query_media_recipes", "media_matrix.csv + media_composition.csv", mediaRowsCount, () => {
      const rockIngredient = (mediaMatrix.ingredients || []).find((ing) => /27632|rock/i.test(ing)) || "Y-27632 (ROCK inhibitor)";
      const rockMatrixMedia = (mediaMatrix.rows || []).filter((r) => Boolean(r.flags?.[rockIngredient])).map((r) => r.medium);
      const rockReagentRows = (mediaComposition.rows || []).filter((r) => /27632|rock/i.test(r.reagent) || /27632|rock/i.test(r.reagentRaw));
      return {
        totalMedia: (mediaMatrix.rows || []).length,
        totalIngredients: (mediaMatrix.ingredients || []).length,
        totalRecipeRows: (mediaComposition.rows || []).length,
        rockIngredient,
        rockMatrixMedia,
        rockReagentRows,
      };
    }, logTelemetry);
    logStep(mediaStep);

    // 6. DepMap 26Q1 map
    const embStep = runLocalTool(data, "query_embedding_cohort", "embedding.csv", embedding.models.length, () => {
      const studyOnMap = (embedding.models || []).filter((m) => m.inPeddep);
      return {
        totalEmbeddingModels: (embedding.models || []).length,
        inCatalogStudy: studyOnMap.filter((m) => m.inCatalog).length,
      };
    }, logTelemetry);
    logStep(embStep);

    // 7. Reference list of the study
    const refStep = runLocalTool(data, "query_peddep_references", "peddep_2021_references.csv", references.rows.length, () => {
      const tokens = targets.normQuery.split(" ").filter((t) => t.length >= 4 && !QUESTION_WORDS.has(t) && !GENERIC_WORDS.has(t));
      for (const d of targets.effectiveDiseases) {
        for (const dt of normalizeText(data, d).split(" ")) {
          if (dt.length >= 4 && !GENERIC_WORDS.has(dt) && !tokens.includes(dt)) tokens.push(dt);
        }
      }
      const scored = (references.rows || []).map((row) => {
        const hay = ` ${normalizeText(data, row.citation)} `;
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(` ${tok} `)) score += tok.length;
        }
        return {row, score};
      }).filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.row.number - b.row.number);

      const background = [9, 13, 19, 26, 30].map((num) => (references.rows || []).find((r) => r.number === num)).filter(Boolean);
      return {
        totalRefs: (references.rows || []).length,
        matched: scored.length > 0,
        matches: scored.length ? scored.slice(0, 4).map((x) => x.row) : background,
      };
    }, logTelemetry);
    logStep(refStep);

    const auditRes = auditStep.result;
    const cultureRes = cultureStep.result;
    const screenRes = screeningStep.result;
    const metRes = metStep.result;
    const mediaRes = mediaStep.result;
    const embRes = embStep.result;
    const refRes = refStep.result;
    const sources = audit.sources || {};
    const intents = targets.intents;
    const total = auditRes.total;
    const listed = auditRes.listedModels[0] || null;
    const overall = cultureRes.overall;
    const overallPct = overall?.known ? CME.ui.formatNum((100 * overall.complete) / overall.known, 1) : null;

    // ---- Tier 1: measured and verified ----
    const verifiedFacts = [];

    const cohortSentences = auditRes.byDisease.map((d) => {
      if (!d.count) return `None of the ${total} childhood-cancer cell lines in the 2021 study (PedDep 2021) are ${d.disease}.`;
      let mapText = `${d.mapped} of ${d.count} are on the early-2026 DepMap 26Q1 map`;
      if (d.mapped === d.count) mapText = d.count === 1 ? "on the early-2026 DepMap 26Q1 map" : `all ${d.count} are on the early-2026 DepMap 26Q1 map`;
      else if (d.mapped === 0) mapText = d.count === 1 ? "not on the early-2026 DepMap 26Q1 map" : "none are on the early-2026 DepMap 26Q1 map";
      const more = d.count > d.names.length ? `, such as ${d.names.join(", ")}` : ` — ${d.names.join(", ")}`;
      return `${d.disease} has ${d.count} of the ${total} childhood-cancer cell lines in PedDep 2021 (${mapText})${more}.`;
    });
    const listedText = listed
      ? `Only one cell line has a verified listing at a public cell bank: ${listed.name} (${listed.id}), listed as ${listed.repository} (checked ${listed.repositoryChecked}).`
      : "No cell line has a verified public cell-bank listing yet.";
    const studyLinks = [];
    if (isSafeHttpUrl(sources.study?.url)) studyLinks.push({label: "PedDep 2021 study paper (Dharia et al., PMC8049517) ↗", url: sources.study.url});
    if (isSafeHttpUrl(sources.cohort?.url)) studyLinks.push({label: "Published table of the 82 cell lines ↗", url: sources.cohort.url});
    if (listed && isSafeHttpUrl(listed.repositoryUrl)) studyLinks.push({label: `Cell bank page: ${listed.repository} ↗`, url: listed.repositoryUrl});
    if (isSafeHttpUrl(sources.identity?.url)) studyLinks.push({label: "Public cell-line ID record (Cellosaurus) ↗", url: sources.identity.url});
    verifiedFacts.push({
      id: "peddep-cohort",
      rank: targets.matchedModels.length ? -2 : 0,
      title: "2021 childhood-cancer gene-switching study (PedDep 2021, Dharia et al.)",
      detail: [
        `This study (PedDep 2021, Dharia et al.) ran CRISPR screens on ${total} childhood-cancer cell lines. A CRISPR screen switches off genes one at a time to find which ones cancer cells cannot live without. Of those ${total} cell lines, ${auditRes.mappedCount} appear on this site's DepMap map — a public database of these experiments on ${embRes.totalEmbeddingModels.toLocaleString("en-US")} cancer cell lines (early-2026 release, 26Q1). ${embRes.inCatalogStudy} of them also match a record in the separate patient-sample lab growth catalog.`,
        ...cohortSentences,
        listedText,
      ].join(" "),
      links: studyLinks,
    });

    if (metRes.rows.length) {
      verifiedFacts.push({
        id: "metmap-measurements",
        rank: intents.metastasis ? -3 : 1,
        title: "Where cancer cells spread in mice (MetMap 500)",
        detail: "MetMap 500 is a study that put cancer cells into mice and measured which organs they spread to (brain, lung, liver, bone, and kidney). The numbers below show the share of tested cell lines that spread clearly to each organ (a spread score, or log10 metastatic potential, above −2). Results in mice are not the same as how cancer spreads in patients.",
        memoLines: metRes.rows.map((r) =>
          `${r.cancerType} (${r.nLines} cell lines tested in mice): ${r.pctMet.all5}% spread overall across all 5 organs (${ORGANS.map((org) => `${org} ${r.pctMet[org]}%`).join(", ")}); average overall spread score (log10 metastatic potential) ${fmtZ(r.potentials.all5)}.`),
        links: [],
      });
    }

    if (overall) {
      const cultureLinks = [];
      if (isSafeHttpUrl(sources.culture?.url)) cultureLinks.push({label: "Lab growth outcomes data (CSV) ↗", url: sources.culture.url});
      verifiedFacts.push({
        id: "culture-outcomes",
        rank: intents.culture ? -4 : 2,
        title: "How often patient tumor samples grow in the lab (separate catalog)",
        detail: `This separate lab catalog tracks how often patient tumor samples grow enough in the lab to be stored and shared (“expansion complete”). Out of ${overall.known} cultures with a known result, ${overall.complete} reached expansion complete (${overallPct}%). In total, the catalog holds ${overall.records} records for ${overall.uniqueModels} distinct cancer models, and ${overall.unresolved} records do not have a result yet (snapshot: ${overall.snapshot}).`,
        note: "These are overall totals for a separate lab catalog. They are not linked to individual cell lines from the 2021 childhood-cancer study (PedDep 2021).",
        memoLines: [...cultureRes.allFormats, ...cultureRes.matchingLineages].map((r) =>
          `${r.lineage === "All lineages" ? formatCultureLabel(r.format) : `Tissue: ${r.lineage}`}: ${r.completeKnown} reached expansion complete${r.completion ? ` (${r.completion})` : ""}, ${r.unresolved} without a result yet.`),
        links: cultureLinks,
      });
    }

    if (mediaRes.totalMedia) {
      verifiedFacts.push({
        id: "media-rock-recipes",
        rank: intents.media ? -5 : 3,
        open: intents.media,
        title: `Growth liquids (media) that include ${mediaRes.rockIngredient} (${mediaRes.rockMatrixMedia.length} of ${mediaRes.totalMedia})`,
        detail: `Growth media is the nutrient liquid cancer cells are grown in. This catalog documents ${mediaRes.totalMedia} written lab recipes with ${mediaRes.totalRecipeRows} listed ingredients. The supplement ${mediaRes.rockIngredient} appears in ${mediaRes.rockMatrixMedia.length} of them: ${mediaRes.rockMatrixMedia.join(", ")}.`,
        memoLines: mediaRes.rockReagentRows.map((r) =>
          `${r.medium}${r.fullName ? ` (${r.fullName})` : ""}: ${fmtMicro(r.concentration)}, written lab recipe (SOP) ${r.sop}, supplier ${r.manufacturer} (catalog no. ${r.catalogNo}).`),
        links: [],
      });
    }

    verifiedFacts.push({
      id: "peddep-references",
      rank: intents.refs ? -1 : 4,
      open: intents.refs,
      title: refRes.matched
        ? `Related research papers cited by PedDep 2021 (${refRes.matches.length} of ${refRes.totalRefs})`
        : `Key background papers cited by PedDep 2021 (${refRes.matches.length} of ${refRes.totalRefs})`,
      detail: "These scientific papers come from the reference list of the 2021 childhood-cancer study (PedDep 2021, Dharia et al.) so you can check the original research.",
      memoLines: refRes.matches.map((r) => `[${r.number}] ${r.citation}${isSafeHttpUrl(r.url) ? ` ${r.url}` : ""}`),
      links: [],
    });
    verifiedFacts.sort((a, b) => a.rank - b.rank);

    const sourceLinks = Object.entries(sources)
      .filter(([, s]) => s && isSafeHttpUrl(s.url))
      .map(([key, s]) => ({label: `${SOURCE_LABELS[key] || s.label} ↗`, url: s.url}));

    // ---- Tier 2: predicted ----
    const inSilicoPredictions = {
      disclaimer: GDSC2_DISCLAIMER,
      cohorts: screenRes.cohorts,
      drugAcross: screenRes.drugAcross,
      missing: screenRes.missing,
      drugCount: screenRes.drugCount,
      typeCount: screenRes.typeCount,
    };

    // ---- Tier 3: not known yet ----
    const evidenceGaps = [];
    for (const disease of screenRes.missing) {
      evidenceGaps.push({
        id: `gap-no-screening-${normalizeText(data, disease).replace(/\s+/g, "-")}`,
        title: `No computer drug estimates for ${disease}`,
        detail: `The drug-estimate dataset covers ${screenRes.typeCount} cancer types and does not include a group named ${disease}.`,
      });
    }
    for (const c of screenRes.cohorts) {
      if (c.hitCount === 0 && c.topDrugs.length) {
        evidenceGaps.push({
          id: `gap-screening-${normalizeText(data, c.cancerType).replace(/\s+/g, "-")}`,
          title: `No drugs reached a strong predicted effect for ${c.cancerType}`,
          detail: `None of the ${c.drugCount} drugs scored below −1 (the cutoff for a predicted hit) for ${c.cancerType}. The strongest predicted effect is ${c.topDrugs[0].drug} at ${fmtZ(c.topDrugs[0].z)}.`,
        });
      }
    }
    for (const disease of metRes.missing) {
      evidenceGaps.push({
        id: `gap-no-metmap-${normalizeText(data, disease).replace(/\s+/g, "-")}`,
        title: `No mouse organ-spread data for ${disease}`,
        detail: `The MetMap 500 mouse study covers ${metastasis.rows.length} cancer types and does not include a group named ${disease}.`,
      });
    }
    const smallMet = metRes.rows.filter((m) => m.nLines <= 10);
    if (smallMet.length) {
      evidenceGaps.push({
        id: "gap-metmap-sample-size",
        title: "Only a few cell lines were tested in mice",
        detail: `${joinList(smallMet.map((m) => `${m.cancerType} (${m.nLines} cell lines)`))}: because so few cell lines were tested, these percentages are rough and may not hold for other lab models of the same cancer.`,
      });
    }
    evidenceGaps.push({
      id: "gap-repository-availability",
      title: `Public cell-bank availability has not been checked for ${auditRes.unknownAvail} of ${total} childhood-cancer cell lines`,
      detail: listed
        ? `Out of the ${total} cell lines in PedDep 2021, only ${listed.name} (${listed.id}) has a verified listing at a public cell bank (${listed.repository}, checked ${listed.repositoryChecked}). Even for ${listed.name}, current stock and shipping times have not been checked.`
        : "No public cell-bank listing has been checked yet.",
    });
    evidenceGaps.push({
      id: "gap-individual-growth",
      title: "No individual lab-growth records for these study cell lines",
      detail: `${auditRes.unknownGrowth === total ? `None of the ${total} childhood-cancer cell lines in PedDep 2021 have` : `${total - auditRes.unknownGrowth} of the ${total} childhood-cancer cell lines in PedDep 2021 have`} an individual lab-growth record in this workspace.${overall ? ` The growth success numbers (${overall.complete} of ${overall.known} reached “expansion complete”) come from a separate catalog of patient samples.` : ""}`,
    });
    if (auditRes.unmappedModels.length) {
      evidenceGaps.push({
        id: "gap-archival-embedding",
        title: `${auditRes.unmappedModels.length} of ${total} childhood-cancer cell lines are missing from the DepMap 26Q1 map`,
        detail: `${joinList(auditRes.unmappedModels.map((m) => `${m.name} (${m.id}, ${m.disease})`))} only appear in the older DepMap ${auditRes.unmappedModels[0].annotationRelease} release, so they do not have a spot on the early-2026 DepMap 26Q1 map.`,
      });
    }

    // ---- Short answer ----
    const modelPoints = targets.matchedModels.slice(0, 3).map((m) => ({
      tier: "verified",
      text: `${m.name} (${m.id}) is a lab-grown cell line for ${m.disease} from the 2021 childhood-cancer study (PedDep 2021). ` +
        (m.mapped ? "It appears on the early-2026 DepMap 26Q1 map. " : `It is listed only in the older DepMap ${m.annotationRelease} release and is missing from the early-2026 26Q1 map. `) +
        (m.availability === "listed"
          ? `Public cell-bank listing: ${m.repository} (checked ${m.repositoryChecked}), though current stock and shipping time are not verified.`
          : "No public cell-bank listing has been checked for it yet."),
    }));

    const diseasePoints = [];
    for (const sentence of cohortSentences) diseasePoints.push({tier: "verified", order: 0, text: sentence});
    for (const c of screenRes.cohorts) {
      for (const item of c.drugScores) {
        diseasePoints.push({
          tier: "predicted",
          order: -3,
          text: `Computer drug estimate for ${item.drug} in ${c.cancerType}: predicted score (z-score) ${fmtZ(item.z)}, ranking ${ordinal(item.rank)} strongest out of ${c.drugCount} drugs${item.z < HIT_Z ? " (counts as a predicted hit, below −1)" : " (does not reach the −1 predicted-hit cutoff)"}. Not tested in the lab or in patients.`,
        });
      }
      if (!c.topDrugs.length) continue;
      const hitText = c.hitCount
        ? `${c.hitCount} of ${c.drugCount} drugs score below −1 (the cutoff for a predicted hit).`
        : `No drug scores below −1 (the cutoff for a predicted hit).`;
      diseasePoints.push({
        tier: "predicted",
        order: intents.screening || targets.matchedDrugs.length ? -2 : 1,
        text: `Computer drug estimates for ${c.cancerType} (lower means a stronger predicted effect in a lab dish): the top three are ${joinList(c.topDrugs.slice(0, 3).map((d) => `${d.drug} (${fmtZ(d.z)})`))}. ${hitText}`,
      });
    }
    for (const disease of screenRes.missing) {
      diseasePoints.push({tier: "gap", order: intents.screening || targets.matchedDrugs.length ? -2 : 1, text: `There are no computer drug estimates for ${disease} in this dataset.`});
    }
    for (const r of metRes.rows) {
      const top = Math.max(...ORGANS.map((org) => r.pctMet[org]));
      const topOrgans = ORGANS.filter((org) => r.pctMet[org] === top);
      const asked = ORGANS.filter((org) => mentions(targets.restQuery, org) && !(topOrgans.includes(org) && top > 0));
      diseasePoints.push({
        tier: "verified",
        order: intents.metastasis ? -2 : 2,
        text: `Organ spread in mice (MetMap 500) for ${r.cancerType}: ${r.pctMet.all5}% of ${r.nLines} tested cell lines spread overall` +
          (top > 0 ? `, most often to the ${joinList(topOrgans)} (${top}%).` : ".") +
          asked.map((org) => ` ${titleCase(org)}: ${r.pctMet[org]}%.`).join("") +
          " (Mouse results do not predict spread in patients.)",
      });
    }
    if (!targets.effectiveDiseases.length) {
      for (const item of screenRes.drugAcross) {
        if (!item.lowest.length) continue;
        diseasePoints.push({
          tier: "predicted",
          order: -3,
          text: `Computer drug estimate for ${item.drug} (lower means a stronger predicted effect in a lab dish): strongest in ${joinList(item.lowest.slice(0, 3).map((x) => `${x.cancerType} (${fmtZ(x.z)})`))}, out of ${item.typeCount} cancer types.`,
        });
      }
    }

    diseasePoints.sort((a, b) => a.order - b.order);

    const topicPoints = [];
    if (intents.media && mediaRes.totalMedia) {
      const concentrations = [...new Set(mediaRes.rockReagentRows.map((r) => fmtMicro(r.concentration)))];
      topicPoints.push({
        tier: "verified",
        text: `The supplement ${mediaRes.rockIngredient} is used in ${mediaRes.rockMatrixMedia.length} of ${mediaRes.totalMedia} lab growth-liquid recipes (growth media): ${mediaRes.rockMatrixMedia.join(", ")}` +
          (concentrations.length === 1 ? `, each at ${concentrations[0]}.` : "."),
      });
    }
    if ((intents.culture || intents.media) && overall) {
      const formatText = cultureRes.mentionedFormats.map((f) => ` ${formatCultureLabel(f.format)}: ${f.complete} of ${f.known}${f.completion ? ` (${f.completion})` : ""}.`).join("");
      topicPoints.push({
        tier: "verified",
        text: `In the separate lab catalog of patient tumor samples, ${overall.complete} of ${overall.known} cultures with a known result grew enough to be stored and shared (“expansion complete”, ${overallPct}%).${formatText}`,
      });
    }
    if (intents.gaps) {
      topicPoints.push({
        tier: "gap",
        text: `Of the ${total} childhood-cancer cell lines in PedDep 2021, ${auditRes.unknownAvail} have not been checked at a public cell bank, ${auditRes.unknownGrowth === total ? "none have" : `${total - auditRes.unknownGrowth} have`} an individual lab-growth record here, and ${auditRes.unmappedModels.length} are missing from the early-2026 DepMap 26Q1 map.`,
      });
    }

    let keyPoints = targets.scope === "question"
      ? [...modelPoints, ...diseasePoints, ...topicPoints]
      : [...modelPoints, ...topicPoints, ...diseasePoints];
    if (!keyPoints.length) {
      keyPoints = [
        {tier: "verified", text: `The 2021 childhood-cancer study (PedDep 2021, Dharia et al.) ran CRISPR gene-switching screens on ${total} cell lines; ${auditRes.mappedCount} appear on the early-2026 DepMap 26Q1 map.`},
      ];
      if (overall) keyPoints.push({tier: "verified", text: `In the separate lab catalog of patient tumor samples, ${overall.complete} of ${overall.known} cultures with a known result grew enough to store and share (“expansion complete”, ${overallPct}%).`});
      if (screenRes.typeCount) keyPoints.push({tier: "predicted", text: `Computer drug estimates (predicted z-scores, not lab tests or medical advice) are available for ${screenRes.drugCount} drugs across ${screenRes.typeCount} cancer types.`});
    }

    let scopeNote = "";
    if (!targets.recognised && targets.scope === "focus") {
      scopeNote = `We could not match that question to a specific cancer type, cell line, drug, or topic in this data, so here is the overview for your sidebar Cancer focus (${targets.focusDisease}).`;
    } else if (!targets.recognised) {
      scopeNote = "We could not match that question to a specific cancer type, cell line, drug, or topic in this data, so here is a general overview. Try naming a cancer type (like Neuroblastoma), a cell line (like TC-71), or a drug (like Olaparib).";
    } else if (targets.scope === "focus") {
      scopeNote = `Your question did not name a cancer type, so the cancer-specific sections below use your sidebar Cancer focus (${targets.focusDisease}).`;
    } else if (targets.scope === "none" && !targets.matchedDrugs.length) {
      scopeNote = "Your question did not name a cancer type, so cancer-specific sections are left out. Name a cancer type in your question — or pick one under Cancer focus in the left sidebar — to include them.";
    }
    const subjects = [
      ...targets.effectiveDiseases,
      ...targets.matchedModels.slice(0, 3).map((m) => m.name),
      ...targets.matchedDrugs,
    ];

    return {
      query: effectiveQuery,
      generatedAt: new Date().toISOString(),
      targets,
      subjects,
      scopeNote,
      keyPoints,
      verifiedFacts,
      sourceLinks,
      inSilicoPredictions,
      evidenceGaps,
      toolsExecuted,
      matchedRefs: refRes.matches,
      matchedModels: targets.matchedModels,
      cultureFormats: cultureRes.allFormats,
      cultureLineages: cultureRes.matchingLineages,
      metastasisRows: metRes.rows,
      rockReagentRows: mediaRes.rockReagentRows,
    };
  }

  function buildMarkdownMemo(synthesis) {
    const lines = [
      "# Cancer Model Evaluation: plain-language data summary",
      "",
      `- **Question:** ${synthesis.query}`,
      `- **Generated:** ${synthesis.generatedAt}`,
      `- **How this was built:** assembled privately in your browser from ${synthesis.toolsExecuted.length} public research datasets saved on this page; nothing was sent over the internet.`,
      "- **Important reminder:** Everything below comes from lab-grown cancer cells or mice, not patients. Nothing here is medical advice.",
      "",
    ];
    if (synthesis.scopeNote) lines.push(`> ${synthesis.scopeNote}`, "");

    lines.push("## Short answer", "");
    for (const point of synthesis.keyPoints) {
      lines.push(`- **${TIER_LABELS[point.tier]}:** ${point.text}`);
    }
    lines.push("");

    lines.push("## 1. Measured lab facts and records", "");
    for (const fact of synthesis.verifiedFacts) {
      lines.push(`### ${fact.title}`);
      if (fact.detail) lines.push(fact.detail);
      for (const row of fact.memoLines || []) lines.push(`- ${row}`);
      if (fact.note) lines.push("", fact.note);
      if (fact.links && fact.links.length) {
        lines.push("", `Sources: ${fact.links.map((l) => `[${l.label.replace(" ↗", "")}](${l.url})`).join(" · ")}`);
      }
      lines.push("");
    }

    const predictions = synthesis.inSilicoPredictions;
    lines.push("## 2. Computer estimates of drug effects (not lab results, not medical advice)", "");
    lines.push(`> ${predictions.disclaimer}`, "");
    for (const cohort of predictions.cohorts) {
      lines.push(`### ${cohort.cancerType}: top five drugs with the strongest predicted effect (lowest scores) out of ${cohort.drugCount}`);
      for (const item of cohort.drugScores) {
        lines.push(`- You asked about ${item.drug}: predicted score (z-score) ${fmtZ(item.z)} (${ordinal(item.rank)} strongest of ${cohort.drugCount})`);
      }
      for (const item of cohort.topDrugs) {
        lines.push(`- ${item.drug}: predicted score (z-score) ${fmtZ(item.z)}${item.z < HIT_Z ? " (predicted hit)" : ""}`);
      }
      lines.push("");
    }
    for (const item of predictions.drugAcross) {
      lines.push(`### ${item.drug}: five cancer types with the strongest predicted effect (lowest scores)`);
      for (const row of item.lowest) lines.push(`- ${row.cancerType}: predicted score (z-score) ${fmtZ(row.z)}${row.z < HIT_Z ? " (predicted hit)" : ""}`);
      lines.push("");
    }
    if (!predictions.cohorts.length && !predictions.drugAcross.length) {
      lines.push("No cancer type or drug with computer estimates was named in the question.", "");
    }

    lines.push("## 3. What is still unknown", "");
    for (const gap of synthesis.evidenceGaps) {
      lines.push(`- **${gap.title}:** ${gap.detail}`);
    }
    lines.push("");

    lines.push("## Data tables checked", "");
    for (const tool of synthesis.toolsExecuted) {
      lines.push(`- ${tool.dataset}: ${tool.rowCount} rows checked in your browser (${tool.toolName})`);
    }

    return lines.join("\n");
  }

  function briefTable(ui, label, headers, rows) {
    return ui.el("div", {className: "p5-table-scroll"},
      ui.el("table", {className: "p5-brief-table", "aria-label": label},
        ui.el("thead", null, ui.el("tr", null,
          ...headers.map((header) => (
            typeof header === "object" && header !== null
              ? ui.el("th", {scope: "col", title: header.title || null}, header.label)
              : ui.el("th", {scope: "col"}, header)
          ))
        )),
        ui.el("tbody", null, ...rows.map(([rowLabel, ...values]) => ui.el("tr", null,
          ui.el("th", {scope: "row"}, rowLabel),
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

  function zCell(ui, z, scale) {
    const width = 50 * Math.min(1, Math.abs(z) / scale);
    const meaning = z < HIT_Z
      ? "Counts as a predicted hit (below −1)."
      : (z < 0
        ? "Stronger predicted effect than a typical cell line, but not below the −1 hit cutoff."
        : "Not predicted to affect these cells more strongly than a typical cell line.");
    return ui.el("span", {
      className: "p5-bar-value",
      title: `Predicted drug score (z-score): ${fmtZ(z)}. ${meaning}`,
    },
      resultBar(ui, z < 0 ? 50 - width : 50, width, true),
      ui.el("span", {className: "p5-drug-z"}, fmtZ(z))
    );
  }

  function citationDetails(ui, title, links) {
    const safe = links.filter((link) => isSafeHttpUrl(link.url));
    return ui.el("details", {className: "p5-citation-details"},
      ui.el("summary", null, `${title} (${safe.length})`),
      ui.el("div", {className: "p5-link-row"}, ...safe.map((link) => ui.link(link.label, link.url)))
    );
  }

  function buildVerifiedFact(ui, fact, synthesis) {
    if (fact.id === "peddep-references") {
      return ui.el("details", {className: "p5-citation-details p5-fact-item", open: Boolean(fact.open)},
        ui.el("summary", null, fact.title),
        fact.detail ? ui.el("p", null, fact.detail) : null,
        ui.el("ul", {className: "p5-cited-works"}, ...synthesis.matchedRefs.map((ref) =>
          ui.el("li", null, ref.citation, " ",
            isSafeHttpUrl(ref.url) ? ui.link(`Read paper ${ref.number} ↗`, ref.url) : null
          )
        ))
      );
    }

    if (fact.id === "media-rock-recipes") {
      return ui.el("details", {className: "p5-citation-details p5-fact-item", open: Boolean(fact.open)},
        ui.el("summary", null, fact.title),
        ui.el("p", null, fact.detail),
        synthesis.rockReagentRows.length
          ? briefTable(ui, "Growth-liquid recipes that include the Y-27632 (ROCK inhibitor) supplement",
            [
              {label: "Growth liquid (medium)", title: "Name of the nutrient liquid recipe used to grow cancer cells in the lab."},
              {label: "Amount in mix (concentration)", title: "Final strength of the supplement in the prepared growth liquid."},
              {label: "Written lab recipe (SOP)", title: "Standard Operating Procedure (SOP) code for the written lab recipe."},
              "Supplier and catalog number",
            ],
            synthesis.rockReagentRows.map((r) => [
              r.fullName ? `${r.medium} · ${r.fullName}` : r.medium,
              fmtMicro(r.concentration),
              r.sop,
              `${r.manufacturer}, ${r.catalogNo}`,
            ]))
          : null
      );
    }

    let evidence = null;
    if (fact.id === "peddep-cohort" && synthesis.matchedModels.length) {
      evidence = briefTable(ui, "Childhood-cancer cell lines named in your question",
        [
          "Cell line (and DepMap ID)",
          "Cancer type",
          {label: "On DepMap 26Q1 map", title: "Whether this cell line appears on the early-2026 DepMap 26Q1 map of about 1,200 cancer cell lines."},
          {label: "Public cell bank", title: "Whether a public biological supplier listing has been checked for this cell line."},
          {label: "Lab growth record", title: "Whether this workspace has an individual lab growth record for this specific cell line."},
        ],
        synthesis.matchedModels.slice(0, 6).map((m) => [
          `${m.name} (${m.id})`,
          m.disease,
          m.mapped ? "Yes" : `No (older ${m.annotationRelease} release only)`,
          m.availability === "listed" && isSafeHttpUrl(m.repositoryUrl)
            ? ui.link(`${m.repository} ↗`, m.repositoryUrl)
            : (m.availability === "listed" ? m.repository : "Not checked yet"),
          m.growth === "unknown" ? "None recorded" : titleCase(m.growth),
        ]));
    }
    if (fact.id === "culture-outcomes") {
      const toRow = (label, row) => [label, row.completeKnown, row.completion || "—", row.unresolved];
      evidence = briefTable(ui, "How often cultures grew enough to store and share, by growth style and tissue",
        [
          "Growth style or body tissue",
          {label: "Grew enough to share / known results", title: "Cultures that reached “expansion complete” out of all cultures with a recorded result."},
          "Success rate",
          "No result yet",
        ], [
          ...synthesis.cultureFormats.map((row) => toRow(formatCultureLabel(row.format), row)),
          ...synthesis.cultureLineages.map((row) => toRow(`Tissue: ${row.lineage}`, row)),
        ]);
    }
    if (fact.id === "metmap-measurements") {
      evidence = ui.el("div", {className: "p5-cohort-grid"}, ...synthesis.metastasisRows.map((row) =>
        ui.el("div", {className: "p5-cohort-card"},
          ui.el("h5", null, `${row.cancerType} · ${row.nLines} cell lines tested in mice`),
          ui.el("p", null, `Spread overall (across all 5 organs): ${row.pctMet.all5}% of lines · average spread score (log10 metastatic potential): ${fmtZ(row.potentials.all5)}`),
          briefTable(ui, `${row.cancerType}: share of cell lines that spread to each organ in mice`,
            ["Organ in mice", "Cell lines that spread there"],
            [...ORGANS].sort((a, b) => row.pctMet[b] - row.pctMet[a]).map((organ) => {
              const percent = row.pctMet[organ];
              return [titleCase(organ), ui.el("span", {className: "p5-bar-value"},
                resultBar(ui, 0, Math.min(100, Math.max(0, percent))),
                ui.el("span", null, `${percent}%`)
              )];
            }))
        )
      ));
    }

    return ui.el("article", {className: "p5-fact-item"},
      ui.el("h4", null, fact.title),
      ui.el("p", null, fact.detail),
      evidence,
      fact.note ? ui.el("p", {className: "p5-fact-note"}, fact.note) : null,
      fact.links?.length ? citationDetails(ui, "Sources", fact.links) : null
    );
  }

  function tierSection(ui, tier, title, note, ...body) {
    return ui.el("section", {className: "p5-tier-card", dataset: {evidenceTier: tier}},
      ui.el("div", {className: "p5-tier-head"},
        ui.el("h3", null, title),
        ui.el("p", {className: "p5-tier-note"}, note)
      ),
      ui.el("div", {className: "p5-tier-body"}, ...body)
    );
  }

  function buildTierSections(ui, synthesis) {
    const verifiedSection = tierSection(ui, "verified", "Measured lab facts and records",
      "These counts, mouse results, and written lab recipes come directly from published research records, so you can check the real-world evidence behind the summary.",
      ...synthesis.verifiedFacts.map((fact) => buildVerifiedFact(ui, fact, synthesis)),
      synthesis.sourceLinks.length ? citationDetails(ui, "All public data sources", synthesis.sourceLinks) : null
    );

    const predictions = synthesis.inSilicoPredictions;
    const allScores = [
      ...predictions.cohorts.flatMap((cohort) => cohort.topDrugs.map(({z}) => Math.abs(z))),
      ...predictions.drugAcross.flatMap((item) => item.lowest.map(({z}) => Math.abs(z))),
    ];
    const scale = Math.max(1, ...allScores);
    const cards = [
      ...predictions.cohorts.map((cohort) =>
        ui.el("article", {className: "p5-cohort-card"},
          ui.el("h4", null, cohort.cancerType),
          ui.el("p", null, cohort.hitCount
            ? `${cohort.hitCount} of ${cohort.drugCount} drugs count as a predicted hit (score below −1, meaning a stronger predicted effect than typical cancer cells).`
            : `None of the ${cohort.drugCount} drugs reaches a predicted hit (score below −1).`),
          ...cohort.drugScores.map((item) => ui.el("p", {className: "p5-drug-focus"},
            `You asked about ${item.drug}: predicted score ${fmtZ(item.z)} (${ordinal(item.rank)} strongest predicted effect out of ${cohort.drugCount} drugs).`)),
          briefTable(ui, `${cohort.cancerType}: five drugs with the strongest predicted effect (lowest scores)`,
            [
              `Top 5 of ${cohort.drugCount} drugs`,
              {
                label: "Predicted drug score (z-score)",
                title: "Computer estimate of how strongly a drug would affect these cancer cells in a lab dish. Lower (more negative) means a stronger predicted effect; below −1 counts as a predicted hit.",
              },
            ],
            cohort.topDrugs.map(({drug, z}) => [drug, zCell(ui, z, scale)]))
        )),
      ...predictions.drugAcross.filter((item) => item.lowest.length).map((item) =>
        ui.el("article", {className: "p5-cohort-card"},
          ui.el("h4", null, `${item.drug} across cancer types`),
          ui.el("p", null, `The five cancer types where ${item.drug} has the strongest predicted effect (lowest scores) out of ${item.typeCount} cancer types.`),
          briefTable(ui, `${item.drug}: five cancer types with the strongest predicted effect (lowest scores)`,
            [
              "Cancer type",
              {
                label: "Predicted drug score (z-score)",
                title: "Computer estimate of how strongly this drug would affect cancer cells in a lab dish. Lower (more negative) means a stronger predicted effect; below −1 counts as a predicted hit.",
              },
            ],
            item.lowest.map(({cancerType, z}) => [cancerType, zCell(ui, z, scale)]))
        )),
    ];
    const predictedSection = tierSection(ui, "predicted", "Computer estimates of drug effects (predicted drug scores)",
      "See which drugs a computer model estimates might affect these lab-grown cancer cells most strongly, to help researchers decide what to test next in a lab dish.",
      ui.el("p", {className: "p5-disclaimer-box"}, predictions.disclaimer),
      ...predictions.missing.map((disease) => ui.el("p", {className: "p5-empty-note"},
        `No computer drug estimates exist for ${disease}: this dataset covers ${predictions.typeCount} cancer types and does not have a group with that name.`)),
      cards.length
        ? ui.el("div", {className: "p5-cohort-grid"}, ...cards)
        : (predictions.missing.length ? null : ui.el("p", {className: "p5-empty-note"},
          `Include a cancer type or a drug name in your question to see computer drug estimates. This dataset covers ${predictions.drugCount} drugs across ${predictions.typeCount} cancer types.`))
    );

    const gapSection = tierSection(ui, "gap", "What is still unknown",
      "These are the gaps and limits in the public data today, so you know what still needs to be checked in a lab before relying on these results.",
      ui.el("ul", {className: "p5-gap-list"}, ...synthesis.evidenceGaps.map((gap) =>
        ui.el("li", {className: "p5-gap-item"},
          ui.el("strong", null, gap.title),
          ui.el("p", null, gap.detail)
        )
      ))
    );

    return ui.el("div", {className: "p5-tier-grid"}, verifiedSection, predictedSection, gapSection);
  }

  function buildShortAnswer(ui, synthesis) {
    return ui.el("section", {className: "p5-short-answer", "aria-label": "Short answer"},
      synthesis.scopeNote ? ui.el("p", {className: "p5-scope-note"}, synthesis.scopeNote) : null,
      ui.el("h3", null, "Short answer"),
      ui.el("p", {className: "p5-short-answer-intro"},
        "Here are the main takeaways from the public data, labeled as verified records, computer estimates, or still unknown."),
      ui.el("ul", {className: "p5-key-points"}, ...synthesis.keyPoints.map((point) =>
        ui.el("li", {dataset: {tier: point.tier}},
          ui.el("span", {
            className: "p5-tier-tag",
            dataset: {tier: point.tier},
            title: TIER_TOOLTIPS[point.tier] || null,
          }, TIER_LABELS[point.tier]),
          ui.el("span", null, point.text)
        )
      ))
    );
  }

  const focusQuestion = (disease) => `What does the data show for ${disease}?`;
  const modelQuestion = (model) => `What do we know about the ${model.name} cell line?`;

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Ask the data",
    slot: "primary",

    mount(container, ctx) {
      let currentCtx = ctx;
      let mounted = true;
      let userEditedQuery = false;
      let activeQuery = "";
      let currentSynthesis = null;

      const ui = ctx.ui;
      const readState = () => currentCtx?.state?.get?.() || {};
      const queryId = ctx.uid("query-input");
      const hintId = ctx.uid("query-hint");

      function loadExample() {
        const focusDisease = readState().selectedDisease || "";
        activeQuery = focusDisease ? focusQuestion(focusDisease) : PRESET_QUERIES[0];
        currentSynthesis = synthesizeEvidence(currentCtx.data, activeQuery, {logTelemetry: false, focusDisease});
      }

      const queryInput = ui.el("input", {
        id: queryId,
        type: "search",
        maxlength: "200",
        autocomplete: "off",
        placeholder: "Try: Is Olaparib predicted to affect neuroblastoma cells?",
        "aria-describedby": hintId,
      });
      const statusEl = ui.el("p", {className: "p5-copilot-status", role: "status"});
      const briefHost = ui.el("div", {className: "p5-brief"});
      const contextRow = ui.el("div", {className: "p5-preset-row p5-context-row"});
      const presetButtons = PRESET_QUERIES.map((preset) => ({
        preset,
        node: ui.el("button", {
          type: "button",
          className: "p5-preset-chip",
          "aria-pressed": "false",
          onClick: () => runUserQuery(preset),
        }, preset),
      }));
      let contextButtons = [];

      function syncChips() {
        for (const {preset, node} of [...presetButtons, ...contextButtons]) {
          node.setAttribute("aria-pressed", String(userEditedQuery && activeQuery === preset));
        }
      }

      function renderContext() {
        const st = readState();
        const focusDisease = st.selectedDisease || "";
        const model = (currentCtx.data?.audit?.models || []).find((m) => m.id === st.selectedModelId);
        const entries = [];
        if (focusDisease) entries.push({preset: focusQuestion(focusDisease), label: `Cancer focus: ${focusDisease}`});
        if (model) entries.push({preset: modelQuestion(model), label: `Selected cell line: ${model.name}`});
        contextButtons = entries.map(({preset, label}) => ({
          preset,
          node: ui.el("button", {
            type: "button",
            className: "p5-preset-chip p5-preset-focus",
            "aria-pressed": "false",
            title: preset,
            onClick: () => runUserQuery(preset),
          }, label),
        }));
        contextRow.hidden = !entries.length;
        contextRow.replaceChildren(...(entries.length
          ? [ui.el("span", {className: "p5-preset-label"}, "Ask about your sidebar selection:"), ...contextButtons.map((entry) => entry.node)]
          : []));
      }

      function renderBrief() {
        if (!mounted) return;
        const synthesis = currentSynthesis;
        const memoText = buildMarkdownMemo(synthesis);
        const actionBar = ui.el("div", {className: "p5-action-bar"},
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            title: "Save this full answer as a plain-text Markdown (.md) file.",
            onClick: () => {
              const ok = ui.downloadText("cme-local-evidence-memo.md", memoText, "text/markdown;charset=utf-8");
              statusEl.textContent = ok
                ? "Saved this answer as cme-local-evidence-memo.md."
                : "File download is not available in this browser. Try Copy answer instead.";
            },
          }, "Download answer"),
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            title: "Copy this full answer as plain text to your clipboard.",
            onClick: async () => {
              const ok = await ui.copyText(memoText);
              if (!mounted) return;
              statusEl.textContent = ok
                ? "Copied this answer to your clipboard."
                : "Clipboard copy is not available here. Try Download answer instead.";
            },
          }, "Copy answer")
        );

        briefHost.replaceChildren(
          ui.el("header", {className: "p5-brief-header"},
            ui.el("div", {className: "p5-brief-heading"},
              ui.el("h2", {className: "p5-feat-title"}, userEditedQuery ? "Answer" : "Example answer"),
              ui.el("p", {className: "p5-feat-subtitle"}, `“${synthesis.query}”`),
              synthesis.subjects.length
                ? ui.el("p", {className: "p5-brief-subjects"}, `About: ${synthesis.subjects.join(" · ")}`)
                : null
            ),
            actionBar
          ),
          buildShortAnswer(ui, synthesis),
          buildTierSections(ui, synthesis)
        );
        syncChips();
      }

      function runUserQuery(nextQuery) {
        if (!mounted) return;
        const text = String(nextQuery || "").trim();
        if (!text) {
          statusEl.textContent = "Type a question first, or click one of the suggested questions below.";
          queryInput.focus?.();
          return;
        }
        activeQuery = text;
        userEditedQuery = true;
        queryInput.value = text;
        currentSynthesis = synthesizeEvidence(currentCtx.data, activeQuery, {
          logTelemetry: true,
          focusDisease: readState().selectedDisease || "",
        });
        statusEl.textContent = currentSynthesis.targets.recognised
          ? `Answer updated using ${currentSynthesis.toolsExecuted.length} public datasets saved on this page. Nothing was sent over the internet.`
          : "No exact match in this data. Showing a general overview instead.";
        renderBrief();
      }

      const form = ui.el("form", {
        className: "p5-copilot-form",
        role: "search",
        onSubmit: (ev) => {
          ev.preventDefault();
          runUserQuery(queryInput.value);
        },
      },
      ui.el("label", {htmlFor: queryId, className: "p5-form-label"}, "Ask a question about the cancer models"),
      ui.el("p", {id: hintId, className: "p5-form-hint"},
        "Type a question to search the public research data saved on this page — everything runs privately in your browser. Try naming a cancer type (like Ewing sarcoma), a cell line (like TC-71), a drug (like Olaparib), or a topic like growth media or mouse spread."),
      ui.el("div", {className: "p5-form-row"},
        queryInput,
        ui.el("button", {type: "submit", className: "cme-btn cme-btn-primary"}, "Ask")
      ));

      loadExample();
      renderContext();
      // The global search box hands a typed question to this view.
      const onAsk = (ev) => {
        const question = String(ev?.detail?.question || CME.pendingQuestion || "").trim();
        CME.pendingQuestion = "";
        if (!mounted || !question) return;
        queryInput.value = question;
        runUserQuery(question);
      };
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("cme:ask", onAsk);
      container.replaceChildren(ui.el("section", {className: "p5-copilot"},
        ui.el("div", {className: "p5-prompt"},
          form,
          ui.el("div", {className: "p5-preset-row", role: "group", "aria-label": "Suggested questions"},
            ...presetButtons.map((entry) => entry.node)),
          contextRow
        ),
        statusEl,
        briefHost
      ));
      renderBrief();
      if (CME.pendingQuestion) onAsk();

      return {
        update(nextCtx) {
          if (!mounted) return;
          currentCtx = nextCtx;
          if (!currentCtx.changed?.includes("selectedDisease")) return;
          const nextFocusDisease = readState().selectedDisease || "";
          renderContext();
          if (!userEditedQuery) {
            loadExample();
          } else {
            currentSynthesis = synthesizeEvidence(currentCtx.data, activeQuery, {
              logTelemetry: false,
              focusDisease: nextFocusDisease,
            });
          }
          statusEl.textContent = "";
          renderBrief();
        },
        unmount() {
          mounted = false;
          if (typeof window !== "undefined" && typeof window.removeEventListener === "function") window.removeEventListener("cme:ask", onAsk);
          container.replaceChildren();
        },
      };
    },
  });
})();
