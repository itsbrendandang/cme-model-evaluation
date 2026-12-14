(() => {
  "use strict";

  const pageSize = 10;
  const storagePrefix = "cme.audit.review.v1.";
  const reviewStates = ["Unreviewed", "Needs follow-up", "Reviewed"];
  const reviews = new Map();
  const el = id => document.getElementById("audit-" + id);
  let data;
  let pending;
  let bound = false;
  let page = 0;
  let selectedId;
  let filtered = [];

  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function sourceLink(title, url) {
    const link = node("a", title);
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function getReview(id) {
    if (reviews.has(id)) return reviews.get(id);
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(storagePrefix + id));
    } catch {
      // Offline or private browser sessions can disable local storage.
    }
    const review = {
      status: reviewStates.includes(saved?.status) ? saved.status : reviewStates[0],
      note: typeof saved?.note === "string" ? saved.note : "",
    };
    reviews.set(id, review);
    return review;
  }

  function evidenceMatch(model, filter) {
    switch (filter) {
      case "listed": return model.availability === "listed";
      case "unverified": return model.availability !== "listed";
      case "growth-gap": return model.growth === "unknown";
      case "mapped": return model.mapped;
      case "unmapped": return !model.mapped;
      default: return true;
    }
  }

  function applyFilters() {
    const query = el("search").value.toLowerCase().trim();
    const disease = el("disease").value;
    const evidence = el("evidence").value;
    filtered = data.models.filter(model =>
      (!disease || model.disease === disease) && evidenceMatch(model, evidence) &&
      [model.id, model.name, model.disease, model.lineage].some(value =>
        String(value ?? "").toLowerCase().includes(query)));
    page = 0;
    renderPage(true);
    renderMetrics();
  }

  function metric(key, count, note) {
    const total = filtered.length;
    const value = el(key + "-value");
    value.replaceChildren(node("strong", count), node("span", " / " + total));
    const bar = el(key + "-bar");
    bar.max = total || 1;
    bar.value = count;
    el(key + "-note").textContent = total ? note : "No eligible models";
  }

  function counts() {
    return {
      listed: filtered.filter(row => row.availability === "listed").length,
      growth: filtered.filter(row => row.growth !== "unknown").length,
      screened: filtered.filter(row => row.screening === "measured").length,
    };
  }

  function renderMetrics() {
    const {listed, growth, screened} = counts();
    metric("availability", listed, "Models with a verified listing");
    metric("growth", growth, "Models with an individual outcome");
    metric("screen", screened, "Models screened in the 2021 study");
  }

  function selectModel(id) {
    selectedId = id;
    for (const row of el("rows").rows) {
      const selected = row.dataset.id === id;
      row.dataset.selected = String(selected);
      row.querySelector("button").setAttribute("aria-pressed", String(selected));
    }
    renderDetail(filtered.find(model => model.id === id));
  }

  function renderPage(syncSelection) {
    const total = filtered.length;
    const start = page * pageSize;
    const visible = filtered.slice(start, start + pageSize);
    const rows = visible.map(model => {
      const row = node("tr");
      row.dataset.id = model.id;
      const identity = node("th");
      identity.scope = "row";
      const button = node("button", null, "audit-model-button");
      button.type = "button";
      button.append(node("span", model.name || model.id), node("small", model.id));
      button.setAttribute("aria-controls", "audit-detail-body");
      button.onclick = () => {
        selectModel(model.id);
        if (window.matchMedia("(max-width: 900px)").matches) {
          el("detail-title").tabIndex = -1;
          el("detail-title").focus();
        }
      };
      identity.append(button);
      const availability = node("td");
      const listed = model.availability === "listed";
      const badge = node("span", listed ? "Listed" : "Unverified", "audit-badge");
      badge.dataset.tone = listed ? "known" : "unknown";
      availability.append(badge);
      row.append(identity, node("td", model.disease || "Unknown"), availability);
      return row;
    });
    el("rows").replaceChildren(...rows);
    el("empty").hidden = total !== 0;
    el("result-count").textContent = total + " of " + data.models.length + " study models";
    el("page-label").textContent = total
      ? (start + 1) + "–" + (start + visible.length) + " of " + total
      : "0 results";
    el("prev").disabled = page === 0;
    el("next").disabled = start + pageSize >= total;
    if (syncSelection || !visible.some(row => row.id === selectedId)) selectedId = visible[0]?.id;
    selectModel(selectedId);
  }

  function renderDetail(model) {
    const body = el("detail-body");
    if (!model) {
      body.replaceChildren(node("p", "No model selected.", "audit-caption"));
      return;
    }
    const name = node("h3", model.name || model.id, "audit-detail-name");
    const id = node("p", model.id, "audit-detail-id");
    const disease = node("p", model.disease || "Disease unknown", "audit-detail-disease");
    const list = node("dl", null, "audit-evidence-list");
    function evidence(label, value, link) {
      const row = node("div", null, "audit-evidence-row");
      const detail = node("dd", value);
      if (link) detail.append(" ", link);
      row.append(node("dt", label), detail);
      list.append(row);
    }
    const listed = model.availability === "listed";
    evidence("Repository", listed ? "Listed" : "Unverified",
      listed && model.repositoryUrl ? sourceLink(model.repository || "Repository record", model.repositoryUrl) : null);
    if (listed && model.repositoryChecked) evidence("Listing checked", model.repositoryChecked);
    evidence("Growth outcome", model.growth === "unknown" ? "Unknown for this model" : model.growth);
    evidence("CRISPR coverage", model.screening === "measured" ? "Screened in 2021 cohort" : "Unknown",
      model.studyUrl ? sourceLink("Study", model.studyUrl) : null);
    evidence("Drug screen", "Model-level result unverified");
    evidence("26Q1 projection", model.mapped ? "Mapped by DepMap ID" : "Coordinates unavailable",
      data.sources.embedding?.url ? sourceLink("Data", data.sources.embedding.url) : null);
    if (model.annotationRelease) evidence("Annotation release", model.annotationRelease);
    const form = node("div", null, "audit-review");
    const review = getReview(model.id);
    const notes = node("textarea");
    notes.rows = 2;
    notes.maxLength = 2000;
    notes.value = review.note;
    const status = node("select");
    for (const option of reviewStates) status.add(new Option(option, option));
    status.value = review.status;
    const statusLabel = node("label", "Review status");
    statusLabel.append(status);
    const noteLabel = node("label", "Local review note");
    noteLabel.append(notes);
    const feedback = node("small", "Review edits stay in this browser.", "audit-caption");
    feedback.setAttribute("role", "status");
    const save = () => {
      review.status = status.value;
      review.note = notes.value;
      try {
        localStorage.setItem(storagePrefix + model.id, JSON.stringify(review));
        feedback.textContent = "Saved in this browser.";
      } catch {
        feedback.textContent = "Kept for this session. Export to retain your review.";
      }
    };
    status.onchange = notes.oninput = save;
    form.append(statusLabel, noteLabel, feedback);
    const back = node("button", "Back to selected model", "audit-back");
    back.type = "button";
    back.onclick = () => el("rows").querySelector('[data-selected="true"] button')?.focus();
    body.replaceChildren(name, id, disease, list, form, back);
  }

  function cultureContext() {
    const c = data.culture;
    const percentage = c.known ? " (" + (100 * c.complete / c.known).toFixed(1) + "%)" : "";
    return c.complete + " of " + c.known + " known outcomes completed expansion" + percentage +
      ". " + c.unresolved + " unresolved across " + c.records + " records and " + c.uniqueModels +
      " distinct models. Snapshot " + c.snapshot + ".";
  }

  function exportAudit(format) {
    const filters = {
      disease: el("disease").selectedOptions[0].text,
      evidence: el("evidence").selectedOptions[0].text,
      query: el("search").value.trim(),
    };
    const time = new Date().toISOString();
    let text;
    if (format === "csv") {
      const rows = [["cohort","snapshot","exported_at","filter_disease","filter_evidence","search","model_id","model_name","disease","lineage","mapped_in_26Q1","catalog_match","availability","repository","repository_url","listing_checked","growth","study_crispr","study_url","drug_screen","annotation_release","review_status","review_note"]];
      for (const m of filtered) {
        const r = getReview(m.id);
        rows.push(["PedDep 2021", data.snapshot, time, filters.disease, filters.evidence, filters.query,
          m.id,m.name,m.disease,m.lineage,m.mapped,m.catalogMatch ?? "unknown",m.availability,
          m.repository,m.repositoryUrl,m.repositoryChecked,m.growth,m.screening,m.studyUrl,"unverified",m.annotationRelease,r.status,r.note]);
      }
      const quote = value => {
        const raw = String(value ?? "");
        const safe = /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw;
        return '"' + safe.replaceAll('"', '""') + '"';
      };
      text = rows.map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
    } else {
      const {listed, growth, screened} = counts();
      const total = filtered.length;
      const lines = ["Cancer Model Evaluation · Coverage audit", "PedDep 2021 pediatric cohort",
        "Dataset snapshot: " + data.snapshot, "Exported: " + time,
        "Filters: " + [filters.disease, filters.evidence, filters.query || "No search"].join(" · "),
        total + " of " + data.models.length + " study models selected.", "",
        "Cohort coverage", listed + "/" + total + " verified repository listings",
        growth + "/" + total + " documented model-level growth outcomes",
        screened + "/" + total + " measured in the historical CRISPR screen",
        "Model-level drug screens: unverified in this audit.", "",
        "Separate catalog context", cultureContext(), "", "Model evidence"];
      for (const m of filtered) {
        const r = getReview(m.id);
        lines.push("", (m.name || m.id) + " · " + m.id + " · " + (m.disease || "Unknown disease"),
          "Repository: " + (m.availability === "listed" ? [m.repository, m.repositoryUrl, m.repositoryChecked].filter(Boolean).join(" · ") : "Unverified"),
          "Model growth: " + m.growth + " · Study CRISPR: " + m.screening,
          "26Q1 coordinates: " + (m.mapped ? "mapped" : "unavailable") + " · Annotation: " + (m.annotationRelease || "unknown"),
          "Review: " + r.status);
        if (r.note) lines.push("Note: " + r.note);
      }
      lines.push("", "Sources");
      for (const source of Object.values(data.sources)) lines.push(source.label + " · " + source.url);
      text = lines.join("\n") + "\n";
    }
    const link = node("a");
    const url = URL.createObjectURL(new Blob([text], {type: format === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8"}));
    link.href = url;
    link.download = "cme-peddep-coverage-" + time.slice(0, 10) + "." + format;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function bind() {
    el("search").oninput = applyFilters;
    el("disease").onchange = el("evidence").onchange = applyFilters;
    el("reset").onclick = () => {
      el("search").value = el("disease").value = "";
      el("evidence").value = "all";
      applyFilters();
      el("search").focus();
    };
    el("prev").onclick = () => { page--; renderPage(true); };
    el("next").onclick = () => { page++; renderPage(true); };
    el("export-report").onclick = () => exportAudit("txt");
    el("export-csv").onclick = () => exportAudit("csv");
    el("retry").onclick = open;
    bound = true;
  }

  async function load() {
    let result;
    if (window.assets) result = JSON.parse(window.assets["/audit.json"]);
    else {
      const response = await fetch("/audit.json");
      if (!response.ok) throw new Error("Audit data unavailable");
      result = await response.json();
    }
    result.models.sort((a, b) =>
      Number(b.availability === "listed") - Number(a.availability === "listed") ||
      (a.name || a.id).localeCompare(b.name || b.id) || a.id.localeCompare(b.id));
    const diseases = [...new Set(result.models.map(m => m.disease).filter(Boolean))].sort();
    for (const name of diseases) el("disease").add(new Option(name, name));
    data = result;
    applyFilters();
    el("context-result").textContent = cultureContext();
    el("culture-source").href = data.sources.culture.url;
    el("content").hidden = false;
    el("export-report").disabled = false;
    el("status").textContent = "";
  }

  async function open() {
    if (!bound) bind();
    if (data || pending) return pending;
    el("retry").hidden = true;
    el("status").textContent = "Loading cohort evidence…";
    pending = load().catch(() => {
      data = null;
      el("status").textContent = "Could not load the audit dataset.";
      el("retry").hidden = false;
    }).finally(() => { pending = null; });
    return pending;
  }

  window.CMEAudit = {open};
})();
