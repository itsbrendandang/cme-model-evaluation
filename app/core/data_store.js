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

  function resolveFocusDisease(selectedDisease) {
    return selectedDisease && String(selectedDisease).trim() ? String(selectedDisease).trim() : "Ewing Sarcoma";
  }

  function buildFormats(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const rows = raw.slice(1).map((cols) => {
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
        raw: cols,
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
    return {headers, raw, rows, lineages, byLineage, overall};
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
    return {headers, drugs, rows};
  }

  function buildMetastasis(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const organs = ["brain", "lung", "liver", "bone", "kidney", "all5"];
    const rows = raw.slice(1).map((cols) => ({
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
    return {headers, organs, rows};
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
    return {headers, ingredients, media, rows, byMedium};
  }

  function buildMediaComposition(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const byMedium = new Map();
    const rows = raw.slice(1).map((cols) => {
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
    return {headers, rows, byMedium};
  }

  function buildEmbedding(csvText, peddepIdsArray) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const peddepIds = new Set(Array.isArray(peddepIdsArray) ? peddepIdsArray : []);
    const byId = new Map();
    const lineageMap = new Map();
    const models = raw.slice(1).map((cols) => {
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
      byId.set(model.id, model);
      lineageMap.set(model.lineage, (lineageMap.get(model.lineage) || 0) + 1);
      return model;
    });
    const lineageCounts = Array.from(lineageMap.entries())
      .map(([lineage, count]) => ({lineage, count}))
      .sort((a, b) => b.count - a.count || a.lineage.localeCompare(b.lineage));
    const top10Lineages = lineageCounts.slice(0, 10).map((d) => d.lineage);
    return {headers, models, byId, peddepIds, lineageCounts, top10Lineages};
  }

  function buildReferences(csvText) {
    const raw = parseCsv(csvText);
    const headers = raw[0];
    const rows = raw.slice(1).map((cols) => ({
      number: Number(cols[0]),
      pmc: cols[1],
      citation: cols[2],
      url: cols[3],
    }));
    return {headers, rows};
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
        peddepIdsText,
        referencesText,
        exampleText,
        organs3dText,
      ] = await Promise.all([
        loadText("/audit.json"),
        loadText("/formats.csv"),
        loadText("/screening.csv"),
        loadText("/metastasis.csv"),
        loadText("/media.csv"),
        loadText("/media_composition.csv"),
        loadText("/embedding.csv"),
        loadText("/peddep_2021_ids.json"),
        loadText("/peddep_2021_references.csv"),
        loadText("/example.json"),
        loadText("/hra_organs_3d.json"),
      ]);

      const audit = JSON.parse(auditText);
      const peddepIds = JSON.parse(peddepIdsText);
      const exampleReview = JSON.parse(exampleText);
      const organs3d = JSON.parse(organs3dText);
      const formats = buildFormats(formatsText);
      const screening = buildScreening(screeningText);
      const metastasis = buildMetastasis(metastasisText);
      const mediaMatrix = buildMediaMatrix(mediaText);
      const mediaComposition = buildMediaComposition(mediaCompText);
      const embedding = buildEmbedding(embeddingText, peddepIds);
      const references = buildReferences(referencesText);

      const diseaseSet = new Set();
      for (const m of audit.models) if (m.disease) diseaseSet.add(m.disease);
      for (const r of screening.rows) if (r.cancerType) diseaseSet.add(r.cancerType);
      for (const r of metastasis.rows) if (r.cancerType) diseaseSet.add(r.cancerType);
      const allDiseases = Array.from(diseaseSet).sort((a, b) => a.localeCompare(b));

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
        exampleReview,
        organs3d,
        allDiseases,
        cloneExampleReview: () => JSON.parse(JSON.stringify(exampleReview)),
        normalizeDisease,
        matchDisease,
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

  CME.data = {
    parseCsv,
    loadText,
    loadAll,
    normalizeDisease,
    matchDisease,
    resolveFocusDisease,
    recordQuery,
    getTelemetry,
    subscribeTelemetry,
    getCached: () => cachedData,
  };
})();
