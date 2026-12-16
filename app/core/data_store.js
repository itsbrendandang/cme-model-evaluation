(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must be initialized by core/registry.js before core/data_store.js.");

  const telemetry = {
    externalCalls: 0,
    queries: [],
  };
  const telemetryListeners = new Set();
  let cachedPromise = null;
  let cachedData = null;

  function parseCsv(text) {
    if (typeof text !== "string") throw new Error("CSV input must be a string.");
    const result = [];
    let row = [];
    let value = "";
    let quoted = false;
    const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;

    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (quoted && ch === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') {
        quoted = !quoted;
      } else if (!quoted && (ch === "," || ch === "\n" || ch === "\r")) {
        row.push(value);
        value = "";
        if (ch !== ",") {
          if (ch === "\r" && text[i + 1] === "\r") {
            // keep extra CR if ever malformed
          } else if (ch === "\r" && text[i + 1] === "\n") {
            i++;
          }
          result.push(row);
          row = [];
        }
      } else {
        value += ch;
      }
    }

    if (quoted) throw new Error("This CSV contains an unterminated quoted value.");
    if (row.length || value) result.push([...row, value]);
    while (result.length && result[result.length - 1].length === 1 && result[result.length - 1][0] === "") {
      result.pop();
    }
    if (!result.length || result.some((r) => r.length !== result[0].length)) {
      throw new Error("This CSV is empty or has uneven rows.");
    }
    return result;
  }

  async function loadText(url) {
    if (typeof window !== "undefined" && window.assets && Object.hasOwn(window.assets, url)) {
      return window.assets[url];
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Asset unavailable: ${url} (${response.status})`);
    }
    return response.text();
  }

  function normalizeDisease(name) {
    return String(name || "")
      .toLowerCase()
      .replaceAll("’", "'")
      .replaceAll("'s", "s")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function matchDisease(a, b) {
    if (!a || !b) return false;
    const na = normalizeDisease(a);
    const nb = normalizeDisease(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const singularA = na.replace(/\bewings\b/g, "ewing");
    const singularB = nb.replace(/\bewings\b/g, "ewing");
    return singularA === singularB || singularA.includes(singularB) || singularB.includes(singularA);
  }

  // Prefer an exact normalized name match, then fall back to the looser matchDisease rule.
  function findDiseaseRow(rows, focusDisease) {
    if (!focusDisease || !Array.isArray(rows) || !rows.length) return null;
    const target = normalizeDisease(focusDisease).replace(/\bewings\b/g, "ewing");
    return rows.find((r) => normalizeDisease(r.cancerType).replace(/\bewings\b/g, "ewing") === target)
      || rows.find((r) => matchDisease(r.cancerType, focusDisease))
      || null;
  }

  function resolveFocusDisease(selectedDisease) {
    return selectedDisease && String(selectedDisease).trim() ? String(selectedDisease).trim() : "Ewing Sarcoma";
  }

  function buildFormats(csvText) {
    const rows = parseCsv(csvText).slice(1).map((cols) => {
      const [lineage, format, records, uniqueModels, unresolved, completeKnown, completion, outcomeFlags, snapshot] = cols;
      const parts = String(completeKnown || "").split("/").map((s) => Number(s.trim()));
      const complete = Number.isFinite(parts[0]) ? parts[0] : 0;
      const known = Number.isFinite(parts[1]) ? parts[1] : 0;
      const pct = completion && completion.endsWith("%") ? Number(completion.slice(0, -1)) : null;
      return {
        lineage,
        format,
        records: Number(records),
        uniqueModels: Number(uniqueModels),
        unresolved: Number(unresolved),
        completeKnown,
        complete,
        known,
        completion,
        completionPct: Number.isFinite(pct) ? pct : null,
        outcomeFlags: Number(outcomeFlags),
        snapshot,
      };
    });
    const lineages = [];
    const byLineage = new Map();
    for (const r of rows) {
      if (!byLineage.has(r.lineage)) {
        byLineage.set(r.lineage, []);
        lineages.push(r.lineage);
      }
      byLineage.get(r.lineage).push(r);
    }
    const overall = rows.find((r) => r.lineage === "All lineages" && r.format === "All formats") || null;
    return {rows, lineages, byLineage, overall};
  }

  function buildScreening(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const drugs = headers.slice(1);
    const rows = raw.slice(1).map((cols) => {
      const cancerType = cols[0];
      const scores = {};
      const values = cols.slice(1).map((v, idx) => {
        const num = v === "" ? null : Number(v);
        const val = num !== null && Number.isFinite(num) ? num : null;
        scores[drugs[idx]] = val;
        return val;
      });
      return {cancerType, scores, values};
    });
    return {drugs, rows};
  }

  function buildMetastasis(csvText) {
    const rows = parseCsv(csvText).slice(1).map((cols) => ({
      cancerType: cols[0],
      potentials: {
        brain: Number(cols[1]),
        lung: Number(cols[2]),
        liver: Number(cols[3]),
        bone: Number(cols[4]),
        kidney: Number(cols[5]),
        all5: Number(cols[6]),
      },
      pctMet: {
        brain: Number(cols[7]),
        lung: Number(cols[8]),
        liver: Number(cols[9]),
        bone: Number(cols[10]),
        kidney: Number(cols[11]),
        all5: Number(cols[12]),
      },
      nLines: Number(cols[13]),
    }));
    return {rows};
  }

  function buildMediaMatrix(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const ingredients = headers.slice(1);
    const byMedium = new Map();
    const media = [];
    const rows = raw.slice(1).map((cols) => {
      const medium = cols[0];
      const flags = {};
      const present = new Set();
      ingredients.forEach((ing, i) => {
        const val = Number(cols[i + 1]) === 1;
        flags[ing] = val;
        if (val) present.add(ing);
      });
      media.push(medium);
      byMedium.set(medium, present);
      return {medium, flags, presentCount: present.size};
    });
    return {ingredients, media, rows, byMedium};
  }

  function buildMediaComposition(csvText) {
    const byMedium = new Map();
    const rows = parseCsv(csvText).slice(1).map((cols) => {
      const item = {
        medium: cols[0],
        sop: cols[1],
        reagent: cols[2],
        type: cols[3],
        concentration: cols[4],
        manufacturer: cols[5],
        catalogNo: cols[6],
        reagentRaw: cols[7],
        fullName: cols[8],
        version: cols[9],
        date: cols[10],
      };
      if (!byMedium.has(item.medium)) byMedium.set(item.medium, []);
      byMedium.get(item.medium).push(item);
      return item;
    });
    return {rows, byMedium};
  }

  function buildEmbedding(csvText, peddepIds) {
    const lineageMap = new Map();
    const models = parseCsv(csvText).slice(1).map((cols) => {
      const model = {
        id: cols[0],
        cellLine: cols[1],
        lineage: cols[2],
        disease: cols[3],
        inCatalog: cols[4] === "yes",
        x: Number(cols[5]),
        y: Number(cols[6]),
        inPeddep: peddepIds.has(cols[0]),
      };
      lineageMap.set(model.lineage, (lineageMap.get(model.lineage) || 0) + 1);
      return model;
    });
    const lineageCounts = Array.from(lineageMap.entries())
      .map(([lineage, count]) => ({lineage, count}))
      .sort((a, b) => b.count - a.count || a.lineage.localeCompare(b.lineage));
    const top10Lineages = lineageCounts.slice(0, 10).map((d) => d.lineage);
    return {models, byId: new Map(models.map((m) => [m.id, m])), peddepIds, lineageCounts, top10Lineages};
  }

  function buildReferences(csvText) {
    const rows = parseCsv(csvText).slice(1).map((cols) => ({
      number: Number(cols[0]),
      pmc: cols[1],
      citation: cols[2],
      url: cols[3],
    }));
    return {rows};
  }

  function recordQuery(toolName, dataset, rowCount, ms = 0) {
    const entry = {
      id: "q-" + (telemetry.queries.length + 1),
      timestamp: new Date().toISOString(),
      toolName: String(toolName || "local_query"),
      dataset: String(dataset || "open_data"),
      rowCount: Number(rowCount) || 0,
      ms: Number(Number(ms || 0).toFixed(2)),
      external: false,
    };
    telemetry.queries.push(entry);
    if (telemetry.queries.length > 100) telemetry.queries.shift();
    for (const fn of Array.from(telemetryListeners)) {
      try {
        fn(getTelemetry());
      } catch {
        // Isolate broken telemetry subscribers.
      }
    }
    return entry;
  }

  function getTelemetry() {
    const totalRowsScanned = telemetry.queries.reduce((acc, q) => acc + q.rowCount, 0);
    return {
      externalCalls: telemetry.externalCalls,
      queryCount: telemetry.queries.length,
      totalRowsScanned,
      queries: telemetry.queries.slice(-25).reverse(),
    };
  }

  function subscribeTelemetry(fn) {
    if (typeof fn !== "function") throw new Error("Telemetry subscriber must be a function.");
    telemetryListeners.add(fn);
    return () => telemetryListeners.delete(fn);
  }

  async function loadAll() {
    if (cachedData) return cachedData;
    if (cachedPromise) return cachedPromise;

    cachedPromise = (async () => {
      const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
      const [
        auditText,
        formatsText,
        screeningText,
        metastasisText,
        mediaText,
        mediaCompText,
        embeddingText,
        referencesText,
        organs3dText,
      ] = await Promise.all([
        loadText("/audit.json"),
        loadText("/formats.csv"),
        loadText("/screening.csv"),
        loadText("/metastasis.csv"),
        loadText("/media.csv"),
        loadText("/media_composition.csv"),
        loadText("/embedding.csv"),
        loadText("/peddep_2021_references.csv"),
        loadText("/hra_organs_3d.json"),
      ]);

      const audit = JSON.parse(auditText);
      const organs3d = JSON.parse(organs3dText);
      const formats = buildFormats(formatsText);
      const screening = buildScreening(screeningText);
      const metastasis = buildMetastasis(metastasisText);
      const mediaMatrix = buildMediaMatrix(mediaText);
      const mediaComposition = buildMediaComposition(mediaCompText);
      // The PedDep 2021 roster is exactly the audit's model list.
      const embedding = buildEmbedding(embeddingText, new Set(audit.models.map((m) => m.id)));
      const references = buildReferences(referencesText);

      // The three sources spell some cancers differently ("Ewing Sarcoma" / "Ewing's Sarcoma",
      // "Rhabdoid" / "Rhabdoid Cancer"). List each once, preferring the roster's spelling.
      const diseaseByKey = new Map();
      const diseaseKey = (name) => normalizeDisease(name).replace(/\bewings\b/g, "ewing").replace(/ cancer$/, "");
      for (const m of audit.models) {
        if (!m.disease) continue;
        const key = diseaseKey(m.disease);
        const seen = diseaseByKey.get(key);
        if (!seen || m.disease.length > seen.length) diseaseByKey.set(key, m.disease);
      }
      for (const r of [...screening.rows, ...metastasis.rows]) {
        if (r.cancerType && !diseaseByKey.has(diseaseKey(r.cancerType))) diseaseByKey.set(diseaseKey(r.cancerType), r.cancerType);
      }
      const allDiseases = Array.from(diseaseByKey.values()).sort((a, b) => a.localeCompare(b));

      const elapsed = (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()) - t0;
      const totalRows =
        audit.models.length +
        formats.rows.length +
        screening.rows.length +
        metastasis.rows.length +
        mediaMatrix.rows.length +
        mediaComposition.rows.length +
        embedding.models.length +
        references.rows.length;
      recordQuery("load_open_data_bundle", "all_9_datasets", totalRows, elapsed);

      cachedData = {
        audit,
        formats,
        screening,
        metastasis,
        mediaMatrix,
        mediaComposition,
        embedding,
        references,
        organs3d,
        allDiseases,
        normalizeDisease,
        matchDisease,
        findDiseaseRow,
        resolveFocusDisease,
        recordQuery,
        getTelemetry,
        subscribeTelemetry,
      };
      return cachedData;
    })();

    try {
      return await cachedPromise;
    } catch (err) {
      cachedPromise = null;
      throw err;
    }
  }

  // The five kinds of evidence the workspace keeps apart. Views use these labels and tones everywhere.
  const EVIDENCE = {
    measured: {label: "Measured in cell lines", short: "Cell line"},
    animal: {label: "Measured in mice", short: "Mouse"},
    predicted: {label: "Computer prediction", short: "Predicted"},
    patient: {label: "Patient-derived culture record", short: "Patient-derived"},
    missing: {label: "Not measured or not recorded", short: "No data"},
  };
  const HIT_CUTOFF = -1;

  const predictedHits = (row, drugs) => (row ? drugs.filter((d) => row.scores[d] !== null && row.scores[d] < HIT_CUTOFF) : []);

  // Everything the bundle records about one cell line, with each gap named as a gap.
  // status: "available" (a record exists), "negative" (checked, nothing found), "missing" (never measured or recorded).
  function modelFacts(data, modelId) {
    if (!data || !modelId) return null;
    const roster = data.audit.models.find((m) => m.id === modelId) || null;
    const emb = data.embedding.byId.get(modelId) || null;
    if (!roster && !emb) return null;
    const src = data.audit.sources;
    const name = roster?.name || emb.cellLine || modelId;
    const disease = roster?.disease || emb?.disease || "";
    const lineage = roster?.lineage || emb?.lineage || "";
    const metRow = findDiseaseRow(data.metastasis.rows, disease);
    const drugRow = findDiseaseRow(data.screening.rows, disease);
    const hits = predictedHits(drugRow, data.screening.drugs);
    const catalog = roster ? roster.catalogMatch : emb.inCatalog;
    const m = [];
    m.push(roster && roster.screening === "measured"
      ? {key: "crispr", label: "CRISPR gene-dependency screen", category: "measured", status: "available", scope: "This cell line",
        value: "Screened in the 2021 pediatric study", source: src.study}
      : {key: "crispr", label: "CRISPR gene-dependency screen", category: "missing", status: "missing", scope: "This cell line",
        value: "Not part of the 2021 pediatric study"});
    m.push(emb
      ? {key: "embedding", label: "Position on the dependency map", category: "measured", status: "available", scope: "This cell line",
        value: `PCA of DepMap 26Q1 gene effects (x ${emb.x.toFixed(2)}, y ${emb.y.toFixed(2)})`, source: src.embedding}
      : {key: "embedding", label: "Position on the dependency map", category: "missing", status: "missing", scope: "This cell line",
        value: `No DepMap 26Q1 record${roster?.annotationRelease ? ` (annotated in ${roster.annotationRelease} only)` : ""}`});
    m.push(catalog === true
      ? {key: "catalog", label: "Verified model catalog", category: "measured", status: "available", scope: "This cell line", value: "ID found in the catalog"}
      : catalog === false
        ? {key: "catalog", label: "Verified model catalog", category: "measured", status: "negative", scope: "This cell line", value: "Checked: ID not in the catalog"}
        : {key: "catalog", label: "Verified model catalog", category: "missing", status: "missing", scope: "This cell line", value: "Not checked (no 26Q1 record)"});
    m.push(roster?.availability === "listed"
      ? {key: "repository", label: "Cell bank listing", category: "measured", status: "available", scope: "This cell line",
        value: `${roster.repository}, checked ${roster.repositoryChecked}. Stock and delivery not verified.`,
        source: {label: roster.repository, url: roster.repositoryUrl}}
      : {key: "repository", label: "Cell bank listing", category: "missing", status: "missing", scope: "This cell line", value: "Not checked"});
    m.push({key: "growth", label: "Growth outcome in culture", category: "missing", status: "missing", scope: "This cell line",
      value: "Not recorded for individual cell lines"});
    m.push(metRow
      ? {key: "metastasis", label: "Spread to organs in mice (MetMap 500)", category: "animal", status: "available", scope: `Cancer type: ${metRow.cancerType}`,
        value: `${metRow.pctMet.all5}% of ${metRow.nLines} tested lines spread to at least one organ. Group result, not this line.`}
      : {key: "metastasis", label: "Spread to organs in mice (MetMap 500)", category: "missing", status: "missing", scope: "Cancer type",
        value: disease ? `${disease} is not in the MetMap 500 groups` : "No cancer type recorded"});
    m.push(drugRow
      ? {key: "drugs", label: "Predicted drug response", category: "predicted", status: "available", scope: `Cancer type: ${drugRow.cancerType}`,
        value: `${hits.length} of ${data.screening.drugs.length} drugs are predicted hits (z below ${HIT_CUTOFF}). Estimate for the cancer type, not a test of this line.`}
      : {key: "drugs", label: "Predicted drug response", category: "missing", status: "missing", scope: "Cancer type",
        value: disease ? `No estimate for ${disease}` : "No cancer type recorded"});
    m.push({key: "patient", label: "Patient-derived culture outcomes", category: "missing", status: "missing", scope: "Aggregate catalog",
      value: "Aggregate records only; none are linked to individual cell lines"});
    const sources = [];
    if (roster) sources.push(src.study, src.cohort);
    if (emb) sources.push(src.embedding);
    if (roster?.repositoryUrl) sources.push({label: `${roster.repository} catalog listing`, url: roster.repositoryUrl}, src.identity);
    sources.push({label: `Cellosaurus search for ${modelId}`, url: `https://www.cellosaurus.org/search?input=${encodeURIComponent(modelId)}`});
    return {
      id: modelId, name, disease, lineage, inRoster: Boolean(roster), inEmbedding: Boolean(emb),
      annotationRelease: roster?.annotationRelease || (emb ? "26Q1" : ""),
      repository: roster?.repository || "",
      measurements: m,
      available: m.filter((x) => x.status !== "missing").length,
      total: m.length,
      metRow, drugRow, hits, sources,
    };
  }

  CME.data = {
    EVIDENCE,
    HIT_CUTOFF,
    predictedHits,
    modelFacts,
    parseCsv,
    loadText,
    loadAll,
    normalizeDisease,
    matchDisease,
    findDiseaseRow,
    resolveFocusDisease,
    recordQuery,
    getTelemetry,
    subscribeTelemetry,
  };
})();
