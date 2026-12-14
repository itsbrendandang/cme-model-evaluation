const $ = (id) => document.getElementById(id);
const views = {
  formats: {
    title: "Patient-derived culture formats", url: "/formats.csv",
    description: "Compare long-term expansion among verified cultures from patient tissue. Choose a lineage to narrow the comparison.",
    source: "The denominator includes records marked expansion complete or terminated. Unresolved records stay outside the rate. Flags mark disagreements with the separate expansion field. IDs may recur across records and formats. Adherent is the catalog label, with dimensionality unconfirmed. These data start after verification and cannot estimate success from fresh tissue.",
  },
  metastasis: {
    title: "Metastatic potential", url: "/metastasis.csv",
    description: "Compare measured metastatic potential in mice across cancer types and organs.",
    source: "MetMap 500 · mean log₁₀ potential in mice. Each group includes at least five cell lines. The all5 column is the combined MetMap measure. The data table includes the percentage of lines above −2 for each measure.",
  },
  screening: {
    title: "Virtual drug screening", url: "/screening.csv",
    description: "Explore model predictions by cancer type. Lower predicted z indicates greater predicted sensitivity.",
    source: "GDSC2 release 8.5 · 25 drugs selected by lowest predicted z across cancer types among drugs with held-out Spearman ≥ 0.3. Values are means across catalog records. These predictions have not been validated for patient treatment decisions.",
  },
  media: {
    title: "Culture media", url: "/media.csv",
    description: "Compare recorded ingredient presence across culture media.",
    source: "Open media matrix · 1 = recorded present · 0 = not recorded",
  },
  embedding: {
    title: "Model embedding", url: "/embedding.csv",
    description: "Explore screened cell lines in a 2D projection of their CRISPR gene dependencies. Nearby models share dependency profiles.",
    source: "DepMap Public release · first two principal components of CRISPRGeneEffect (Chronos). Point color is Oncotree lineage; outlined points are in the verified catalog. Distances are a linear summary and understate nonlinear structure; axes have no units.",
  },
  literature: {
    title: "Literature evidence",
    description: "Inspect the sources behind a review and record your assessment.",
    source: "Candidate findings require human review. Confirm each passage supports the stated result. Save decisions as JSON before changing views.",
  },
};

let active = "formats";
let mode = "heat";
let rows = [];
let page = 0;
let generation = 0;
const pageSize = 30;

function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function parseCsv(text) {
  const result = [];
  let row = [], value = "", quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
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
        if (ch === "\r" && text[i + 1] === "\n") i++;
        result.push(row);
        row = [];
      }
    } else {
      value += ch;
    }
  }
  if (quoted) throw new Error("This CSV contains an unterminated quoted value.");
  if (row.length || value) result.push([...row, value]);
  if (!result.length || result.some((r) => r.length !== result[0].length)) {
    throw new Error("This CSV is empty or has uneven rows.");
  }
  return result;
}

let imported = null;
let worker = null;
let review = null;
let dirty = false;
let revision = 0;
let lastLineage = "All lineages";
const kinds = {formats:"Verified catalog", screening:"Predicted response", metastasis:"Measured in mice", media:"Recorded ingredients", embedding:"Dependency map", literature:"Evidence review"};

async function loadAsset(url) {
  if (window.assets) return window.assets[url];
  const response = await fetch(url);
  if (!response.ok) throw new Error("Data unavailable. Reopen this tab to retry.");
  return response.text();
}

function download(text, name, type = "text/csv") {
  const link = $("download");
  URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(new Blob([text], {type}));
  link.download = name;
  link.hidden = false;
}

function setDirty(value) {
  dirty = value;
  $("download").classList.toggle("dirty", value);
  $("download").textContent = "Save review ↓" + (value ? " · unsaved changes" : "");
}

const discard = () => !dirty || confirm("Discard unsaved review decisions? Choose Cancel, then Save review to keep them.");

// Loading progress and errors use separate live regions so they are never confused.
function report(loading = "", error = "") {
  $("status").textContent = loading;
  $("error").textContent = error;
}

function pagination(count, unit) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  $("page").textContent = count ? count.toLocaleString() + " " + unit : "No matching results";
  if (pages > 1) $("page").textContent += " · Page " + (page + 1) + " of " + pages;
  $("paging").hidden = pages <= 1;
  $("prev").disabled = page === 0;
  $("next").disabled = page >= pages - 1;
}

function cultureSummary(total) {
  const box = $("summary");
  box.replaceChildren();
  for (const [label, value] of [["Verified records", total[2]], ["Unique model IDs", total[3]],
            ["Known outcomes", Number(total[2]) - Number(total[4])], ["Unresolved", total[4]]]) {
    const stat = element("div", label);
    stat.append(element("strong", value));
    box.append(stat);
  }
  box.hidden = false;
  $("source").textContent = "Catalog updated " + total[8] + ". " + views.formats.source;
}

function rateCell(cell, row) {
  const known = Number(row[2]) - Number(row[4]);
  cell.className = "rate";
  if (!known) {
    cell.textContent = "No known outcomes";
    return;
  }
  const track = element("span");
  track.className = "track";
  const fill = element("i");
  fill.style.width = row[6];
  track.append(fill);
  cell.prepend(track);
  if (known < 5) cell.append(element("small", "Fewer than 5"));
}

// Quantized heatmap steps: [fill, text]. Each text color passes WCAG AA (≥ 4.5:1) on its fill.
// WCAG 2 relative-luminance contrast, text white or ink #24232c:
//   signed  #285890/white 7.27 · #c5d8ee/ink 10.68 · #f3f3f6/ink 14.03 · #f6cfbf/ink 10.80 · #a83c18/white 6.32
//   purple  #f1effb/ink 13.67 · #d6cef3/ink 10.34 · #b3a4e8/ink 6.95 · #6a50c4/white 5.90 · #3f2590/white 11.18
// The legend is built from these same steps.
const ink = "#24232c";
const ramps = {
  signed: [["#285890","white"], ["#c5d8ee",ink], ["#f3f3f6",ink], ["#f6cfbf",ink], ["#a83c18","white"]],
  purple: [["#f1effb",ink], ["#d6cef3",ink], ["#b3a4e8",ink], ["#6a50c4","white"], ["#3f2590","white"]],
};
// Step i covers values from breaks[i - 1] (inclusive) up to breaks[i].
const scales = {
  screening: {ramp: ramps.signed, breaks: [-1,-.5,.5,1], unit: "Mean predicted z (lower = more sensitive)"},
  metastasis: {ramp: ramps.purple, breaks: [-3.5,-3,-2.5,-2], unit: "Mean log₁₀ potential"},
  media: {ramp: [ramps.purple[0], ramps.purple[4]], breaks: [.5], unit: "Ingredient", labels: ["0 · Not recorded", "1 · Present"]},
};

const number = (value) => String(value).replace("-", "−");

function stepLabel(scale, i) {
  const b = scale.breaks;
  if (scale.labels) return scale.labels[i];
  if (i === 0) return "Below " + number(b[0]);
  if (i === b.length) return number(b[i - 1]) + " or above";
  return number(b[i - 1]) + " to " + number(b[i]);
}

function shade(cell, value) {
  const scale = scales[active];
  if (!scale || !Number.isFinite(value)) return;
  [cell.style.backgroundColor, cell.style.color] = scale.ramp[scale.breaks.filter(b => value >= b).length];
}

function draw(headers, data, count) {
  pagination(count, active === "formats" ? "formats" : "rows");
  const chart = $("chart");
  chart.replaceChildren();
  if (!count) {
    chart.append(element("p", "No results. Try a different filter."));
    return;
  }
  let columns = headers.map((_, i) => i);
  if (active === "formats") columns = [1,2,3,4,5,6,7];
  if (active === "metastasis" && mode === "heat") columns = [0,1,2,3,4,5,6,headers.length - 1];
  const table = element("table");
  table.setAttribute("aria-label", views[active].title);
  if (mode === "heat") table.className = "matrix";
  const head = table.createTHead().insertRow();
  for (const index of columns) {
    const label = headers[index];
    const th = element("th", label === "n_lines" ? "Cell lines" : label);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of data) {
    const tr = body.insertRow();
    for (const index of columns) {
      const first = index === columns[0];
      const cell = element(first ? "th" : "td", row[index] || "—");
      if (first) cell.scope = "row";
      else if (active === "formats" && index === 6) rateCell(cell, row);
      else if (mode === "heat" && row[index] && headers[index] !== "n_lines") shade(cell, Number(row[index]));
      tr.append(cell);
    }
  }
  chart.append(table);
  chart.scrollTop = 0;
}

function lineageColor(name) {
  let hash = 7;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) % 100003;
  return "hsl(" + hash % 360 + ",56%,42%)";
}

let peddepIds = new Set();

function renderEmbedding(filter) {
  if (!rows.length) return;
  $("search").placeholder = "Find cell line, lineage or disease…";
  $("source").textContent = views.embedding.source;
  $("download").hidden = false;
  $("legend").hidden = $("paging").hidden = true;
  const lineage = $("lineage").value;
  const allModels = rows.slice(1);
  const studySelected = $("cohort").value === "peddep";
  const data = studySelected ? allModels.filter(row => peddepIds.has(row[0])) : allModels;
  const match = (row) => (lineage === "All lineages" || row[2] === lineage) &&
    (!filter || (row[0] + " " + row[1] + " " + row[2] + " " + row[3]).toLowerCase().includes(filter));
  const shown = data.filter(match).length;
  $("page").textContent = studySelected
    ? shown + " highlighted · " + data.length + " of " + peddepIds.size + " study models mapped"
    : shown.toLocaleString() + " of " + data.length.toLocaleString() + " screened models";
  const chart = $("chart");
  chart.replaceChildren();
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const width = 960, height = 580, pad = 26;
  svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.setAttribute("class", "embedding");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Two-dimensional embedding of CRISPR gene dependencies");
  const xs = allModels.map(row => Number(row[5])), ys = allModels.map(row => Number(row[6]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const sx = v => pad + (v - x0) / (x1 - x0 || 1) * (width - 2 * pad);
  const sy = v => height - pad - (v - y0) / (y1 - y0 || 1) * (height - 2 * pad);
  const tip = element("div");
  tip.id = "tooltip";
  tip.hidden = true;
  for (const row of data) {
    const dot = document.createElementNS(ns, "circle");
    const cx = sx(Number(row[5])), cy = sy(Number(row[6]));
    dot.setAttribute("cx", cx.toFixed(1));
    dot.setAttribute("cy", cy.toFixed(1));
    dot.setAttribute("r", row[4] === "yes" ? 5.5 : 3.2);
    dot.setAttribute("fill", lineageColor(row[2]));
    dot.setAttribute("class", "dot" + (match(row) ? "" : " lighter") + (row[4] === "yes" ? " catalog" : ""));
    dot.onmouseenter = () => {
      tip.replaceChildren(element("strong", row[1] || row[0]), element("div", row[2]), element("div", row[3]),
        element("small", row[0] + (row[4] === "yes" ? " · In verified catalog" : "")));
      tip.hidden = false;
      const box = svg.getBoundingClientRect();
      tip.style.left = Math.min(cx / width * box.width + 18, Math.max(0, box.width - 250)) + "px";
      tip.style.top = (cy / height * box.height + chart.scrollTop + 14) + "px";
    };
    dot.onmouseleave = () => { tip.hidden = true; };
    svg.append(dot);
  }
  chart.append(svg, tip);
  const counts = new Map();
  for (const row of data) counts.set(row[2], (counts.get(row[2]) || 0) + 1);
  const swatches = element("div");
  swatches.className = "swatches";
  for (const [name, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    const item = element("button", name + " " + count);
    const mark = element("i");
    mark.style.backgroundColor = lineageColor(name);
    item.prepend(mark);
    item.setAttribute("aria-pressed", String(lineage === name));
    item.onclick = () => {
      lastLineage = $("lineage").value = lineage === name ? "All lineages" : name;
      render();
    };
    swatches.append(item);
  }
  chart.append(swatches);
}

function render() {
  const filter = $("search").value.toLowerCase().trim();
  const offset = page * pageSize;
  if (active === "literature") return renderReview();
  if (active === "embedding") return renderEmbedding(filter);
  const local = imported && mode === "table";
  $("search").placeholder = local ? "Find model or drug…" : active === "media" ? "Find medium…" : "Find cancer type…";
  $("source").textContent = local ? "Local screening predictions · " + imported : views[active].source;
  $("download").hidden = Boolean(local) || !rows.length;
  const scale = mode === "heat" && scales[active];
  $("legend").hidden = !scale;
  if (scale) {
    const steps = element("span");
    steps.className = "steps";
    scale.ramp.forEach(([background, color], i) => {
      const block = element("span", stepLabel(scale, i));
      block.style.backgroundColor = background;
      block.style.color = color;
      steps.append(block);
    });
    $("legend").replaceChildren(scale.unit, steps, "— Missing");
  }
  if (local) {
    worker.postMessage({filter, offset, pageSize, revision: ++revision});
    return;
  }
  if (!rows.length) return;
  let data = rows.slice(1);
  if (active === "formats") {
    data = data.filter(row => row[0] === $("lineage").value);
    cultureSummary(data.find(row => row[1] === "All formats"));
    data = data.filter(row => row[1] !== "All formats");
  }
  if (filter) data = data.filter(row => row[0].toLowerCase().includes(filter));
  draw(rows[0], data.slice(offset, offset + pageSize), data.length);
}

// Parse quoted CSV records off the UI thread. Only send the requested page to the DOM.
function screeningReader() {
  let headers, records = [];
  self.onmessage = async ({data}) => {
    if (data.file) {
      try {
        const reader = data.file.stream().pipeThrough(new TextDecoderStream()).getReader();
        let pending = "", quoted = false;
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          let start = 0;
          for (let i = 0; i < value.length; i++) {
            if (value[i] === '"') quoted = !quoted;
            if (value[i] === "\n" && !quoted) {
              records.push((pending + value.slice(start, i)).replace(/\r$/, ""));
              start = i + 1;
              pending = "";
            }
          }
          pending += value.slice(start);
        }
        if (quoted) throw new Error();
        if (pending) records.push(pending);
        headers = parseCsv(records.shift())[0];
        if (!["model_id","DRUG_NAME","predicted_z"].every(name => headers.includes(name))) throw new Error();
        self.postMessage({ready:true, legacy: !headers.includes("catalog_row")});
      } catch {
        self.postMessage({error:"Choose the catalog_virtual_screen.csv export with model_id, DRUG_NAME and predicted_z."});
      }
      return;
    }
    const result = [];
    let count = 0;
    for (const record of records) {
      if (!record || (data.filter && !record.toLowerCase().includes(data.filter))) continue;
      if (count >= data.offset && result.length < data.pageSize) result.push(parseCsv(record)[0]);
      count++;
    }
    self.postMessage({headers, result, count, revision:data.revision});
  };
}

function importScreen(file) {
  worker?.terminate();
  imported = null;
  $("table").textContent = "Data table";
  changeMode("heat");
  report("Reading local screening records…");
  const code = parseCsv.toString() + "\n(" + screeningReader.toString() + ")()";
  const url = URL.createObjectURL(new Blob([code], {type:"text/javascript"}));
  worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.onerror = () => report("", "Could not read this screening file.");
  worker.onmessage = ({data}) => {
    if (data.error) {
      report("", data.error);
      render();
    } else if (data.ready) {
      imported = file.name + (data.legacy ? " · Legacy export. Repeated IDs may inflate counts." : "");
      report();
      $("table").textContent = "Model records";
      $("search").value = "";
      changeMode("table");
    } else if (data.revision === revision && mode === "table") {
      draw(data.headers, data.result, data.count);
    }
  };
  worker.postMessage({file});
}

function openReview(data) {
  if (data?.schema_version !== 1 || !Array.isArray(data.papers) || data.papers.length > 1000 ||
      data.papers.some(p => !p || !Array.isArray(p.passages) || p.passages.length > 100 ||
        p.passages.some(s => typeof s?.text !== "string" || typeof s.location !== "string"))) {
    throw new Error("Choose a version 1 review JSON export.");
  }
  review = data;
  page = 0;
  setDirty(false);
  renderReview();
}

function renderReview() {
  if (!review) return;
  const chart = $("chart");
  const papers = review.papers;
  const assessed = papers.filter(p => p.assessment?.status === "needs_human_review").length;
  chart.replaceChildren(element("h3", review.question || "Literature review"),
    element("p", (review.provider || "Retrieval only") + " · " + papers.length + " retrieved of " +
      (review.hit_count ?? "unknown") + " matches · " + assessed + " candidate assessments"));
  pagination(papers.length, "papers");
  for (const paper of papers.slice(page * pageSize, (page + 1) * pageSize)) {
    const box = element("details");
    box.append(element("summary", paper.title || paper.id));
    const a = paper.assessment || {};
    box.append(element("p", [a.status, a.label, a.error, paper.retrieval_warning].filter(Boolean).join(" · ")));
    if (paper.source && paper.id && paper.source !== "example") {
      const link = element("a", "View original paper ↗");
      link.href = "https://europepmc.org/article/" + encodeURIComponent(paper.source) + "/" + encodeURIComponent(paper.id);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      box.append(link);
    }
    for (const key of ["cell_line","perturbation","comparison","readout","outcome","dataset_origin"]) {
      if (a[key]) box.append(element("p", key.replaceAll("_", " ") + " · " + a[key]));
      if (a.support?.[key]?.quote) box.append(element("blockquote", a.support[key].quote));
    }
    if (a.quote) box.append(element("blockquote", a.quote));
    for (const passage of paper.passages) box.append(element("h4", passage.location), element("p", passage.text));
    const choice = element("select");
    choice.setAttribute("aria-label","Reviewer decision");
    for (const value of ["Pending","Accept","Reject"]) choice.add(new Option(value, value));
    choice.value = paper.decision?.value || "Pending";
    const notes = element("input");
    notes.placeholder = "Reviewer notes";
    notes.value = paper.decision?.notes || "";
    const save = () => {
      paper.decision = {value:choice.value, notes:notes.value};
      download(JSON.stringify(review,null,2), "review-decisions.json", "application/json");
      setDirty(true);
    };
    choice.onchange = notes.oninput = save;
    box.append(choice, notes);
    if (a.reason) box.append(element("p", a.reason));
    chart.append(box);
  }
  download(JSON.stringify(review,null,2), "review-decisions.json", "application/json");
}

function changeMode(value) {
  if (imported && mode !== value) $("search").value = "";
  mode = value;
  page = 0;
  for (const key of ["heat","table"]) $(key).setAttribute("aria-pressed", String(value === key));
  render();
}

async function select(view) {
  if (!discard()) {
    history.replaceState(null, "", "#" + active);
    return;
  }
  setDirty(false);
  const request = ++generation;
  worker?.terminate();
  worker = imported = review = null;
  active = view;
  rows = [];
  page = 0;
  const config = views[view];
  for (const button of document.querySelectorAll("[data-view]")) {
    if (button.dataset.view === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  const auditOpen = view === "audit";
  const timelineOpen = view === "trajectories";
  $("audit-view").hidden = !auditOpen;
  $("trajectory-view").hidden = !timelineOpen;
  $("explorer-view").hidden = auditOpen || timelineOpen;
  document.title = (auditOpen ? "Model audit" : timelineOpen ? "Trajectories" : config.title) + " · Cancer Model Evaluation";
  if (auditOpen) {
    window.CMEAudit.open();
    return;
  }
  if (timelineOpen) return;
  $("cohort-label").hidden = true;
  $("peddep-note").hidden = view !== "embedding";
  $("heading").textContent = config.title;
  $("kind").textContent = kinds[view];
  $("description").textContent = config.description;
  $("source").textContent = config.source;
  $("chart").replaceChildren();
  $("chart").scrollLeft = 0;
  $("search").value = $("file").value = $("page").textContent = "";
  for (const id of ["lineages","summary","modes","search-label","paging","download","legend","import","example"]) $(id).hidden = true;
  $("table").textContent = "Data table";
  $("download").textContent = view === "literature" ? "Save review ↓" : "Download CSV ↓";
  report("Loading…");
  try {
    if (view === "literature") {
      $("import").hidden = $("example").hidden = false;
      $("import").textContent = "Open review JSON";
      report();
      $("chart").append(element("p","Load a fictional example or open a local review. Save decisions before leaving this view."));
      return;
    }
    const [csv, cohort] = await Promise.all([
      loadAsset(config.url),
      view === "embedding" ? loadAsset("/peddep_2021_ids.json") : null,
    ]);
    if (request !== generation) return;
    if (view === "embedding") {
      peddepIds = new Set(JSON.parse(cohort));
      $("cohort-label").hidden = false;
      $("download").textContent = "Download all models ↓";
    }
    rows = parseCsv(csv);
    download(csv, view + ".csv");
    if (view === "formats" || view === "embedding") {
      $("lineages").hidden = false;
      const names = new Set(rows.slice(1).map(row => row[view === "formats" ? 0 : 2]));
      const options = view === "formats" ? Array.from(names) : ["All lineages", ...Array.from(names).sort()];
      $("lineage").replaceChildren(...options.map(name => new Option(name, name)));
      $("lineage").value = names.has(lastLineage) ? lastLineage : "All lineages";
      if (view === "embedding") $("search-label").hidden = false;
    } else {
      $("search-label").hidden = $("modes").hidden = false;
    }
    if (view === "screening") {
      $("import").hidden = false;
      $("import").textContent = "Open model CSV";
    }
    report();
    changeMode(view === "formats" ? "table" : "heat");
  } catch (error) {
    if (request === generation) report("", error.message);
  }
}

document.querySelectorAll("[data-view]").forEach(button =>
  button.onclick = () => { location.hash = button.dataset.view; });
$("heat").onclick = () => changeMode("heat");
$("table").onclick = () => changeMode("table");
$("import").onclick = () => {
  if (!discard()) return;
  $("file").accept = active === "literature" ? ".json" : ".csv";
  $("file").value = "";
  $("file").click();
};
async function loadReview(file) {
  const request = ++generation;
  report("Loading review…");
  try {
    if (file?.size > 12 * 1024 * 1024) throw new Error("Choose a review smaller than 12 MiB.");
    const text = file ? await file.text() : await loadAsset("/example.json");
    if (request === generation) {
      openReview(JSON.parse(text));
      report();
    }
  } catch (error) {
    if (request === generation) report("", error.message);
  }
}
$("file").onchange = () => {
  const file = $("file").files[0];
  if (file) active === "literature" ? loadReview(file) : importScreen(file);
};
$("example").onclick = () => discard() && loadReview(null);
$("download").onclick = () => { if (dirty) setDirty(false); };
addEventListener("beforeunload", (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = "";
});
$("cohort").onchange = () => render();
$("search").oninput = () => { page = 0; render(); };
$("prev").onclick = () => { page--; render(); };
$("next").onclick = () => { page++; render(); };
$("lineage").onchange = () => { lastLineage = $("lineage").value; page = 0; render(); };
$("peddep-references").ontoggle = async () => {
  const list = $("reference-list");
  if (!$("peddep-references").open || list.childElementCount) return;
  $("reference-status").textContent = "Loading references…";
  try {
    const csv = await loadAsset("/peddep_2021_references.csv");
    const items = parseCsv(csv).slice(1).map(([number, pmc, citation, url]) => {
      const item = element("li");
      item.value = Number(number);
      const link = element("a", citation);
      link.href = url;
      item.append(link, " (PMC " + pmc + ")");
      return item;
    });
    list.replaceChildren(...items);
    $("reference-status").textContent = "";
  } catch {
    $("reference-status").textContent = "References unavailable. Close and reopen this list to retry.";
  }
};
function route() {
  const requested = location.hash.slice(1);
  const view = requested === "audit" || requested === "trajectories" || Object.hasOwn(views, requested)
    ? requested : "audit";
  select(view);
}
addEventListener("hashchange", route);
route();
