const $ = (id) => document.getElementById(id);
const views = {
  formats: {
    title: "Patient-derived culture formats", url: "/formats.csv",
    description: "Which cultures reached long-term expansion after verification? Compare recorded formats within a tumor lineage.",
    source: "Direct patient tissue only. Known outcomes = expansion complete or terminated. Each row of the source catalog describes a model in a culture format. A model can appear in multiple formats.",
  },
  metastasis: {
    title: "Metastatic potential", url: "/metastasis.csv",
    description: "Compare measured metastatic potential in mice across cancer types and organs.",
    source: "MetMap 500 · mean log₁₀ potential · groups with at least five cell lines",
  },
  screening: {
    title: "Virtual drug screening",
    description: "Explore model predictions by cancer type. Lower predicted z indicates greater predicted sensitivity.",
    source: "Catalog virtual screen · predictions from GDSC2-trained models · held-out Spearman ≥ 0.3 for the plotted drugs",
  },
  media: {
    title: "Culture media", url: "/media.csv",
    description: "Compare recorded ingredient presence across culture media.",
    source: "Open media matrix · 1 = recorded present · 0 = not recorded",
  },
  literature: {
    title: "Literature evidence",
    description: "Open a review export and inspect source passages and candidate assessments.",
    source: "Local review export · model assessments require human review",
  },
};

let active = "metastasis";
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

function renderRows() {
  $("chart").replaceChildren();
  $("paging").hidden = true;
  if (active === "screening" && mode === "heat") {
    const img = element("img");
    img.src = "/screening.png";
    img.alt = "Predicted drug response by cancer type. Blue and red indicate opposite ends of the predicted z scale.";
    $("chart").append(img);
    return;
  }
  if (!rows.length) {
    $("chart").append(element("p", "Choose a local CSV to view screening data."));
    return;
  }

  const [headers, ...body] = rows;
  const filter = $("search").value.trim().toLowerCase();
  const selected = active === "formats" ? body.filter((row) => row[0] === $("lineage").value) : body;
  const filtered = selected.filter((row) => row.some((value) => value.toLowerCase().includes(filter)));
  const total = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, total - 1);
  const columns = active === "formats" ? [1, 2, 3, 4, 5] : active === "metastasis" && mode === "heat" ? [0, 1, 2, 3, 4, 5, 6, headers.length - 1]
    : headers.map((_, i) => i);
  const table = element("table");
  table.setAttribute("aria-label", views[active].title);
  const head = table.createTHead().insertRow();
  for (const index of columns) {
    const th = element("th", headers[index]);
    th.scope = "col";
    head.append(th);
  }
  const tbody = table.createTBody();
  for (const row of filtered.slice(page * pageSize, (page + 1) * pageSize)) {
    const tr = tbody.insertRow();
    for (const index of columns) {
      const value = row[index];
      const cell = element(index === columns[0] ? "th" : "td", value || "—");
      if (index === columns[0]) cell.scope = "row";
      if (!value) cell.classList.add("missing");
      const number = Number(value);
      if (mode === "heat" && value && index && Number.isFinite(number) &&
          !(active === "metastasis" && headers[index] === "n_lines")) {
        const strength = active === "media" ? number : (number + 4) / 4.5;
        const alpha = Math.max(0.06, Math.min(1, strength));
        cell.style.background = `rgba(82,51,171,${alpha})`;
        if (alpha > 0.63) cell.style.color = "white";
      }
      tr.append(cell);
    }
  }
  $("chart").append(table);
  $("paging").hidden = false;
  $("page").textContent = `${filtered.length.toLocaleString()} rows · ${page + 1} / ${total}`;
  $("prev").disabled = page === 0;
  $("next").disabled = page + 1 >= total;
}

function renderLiterature(data) {
  if (data.schema_version !== 1 || !Array.isArray(data.papers)) throw new Error("Expected a version 1 literature export.");
  $("chart").replaceChildren(element("h2", data.question || "Review"));
  $("chart").append(element("p", `${data.papers.length} papers · ${data.provider || "Retrieval only"}`));
  for (const paper of data.papers) {
    const section = element("details");
    section.append(element("summary", paper.title || paper.id || "Untitled paper"));
    const assessment = paper.assessment || {};
    section.append(element("p", [assessment.status, assessment.label, assessment.outcome].filter(Boolean).join(" · ")));
    section.append(element("p", [paper.doi && `DOI ${paper.doi}`, paper.pmid && `PMID ${paper.pmid}`, paper.pmcid].filter(Boolean).join(" · ")));
    if (assessment.quote) section.append(element("blockquote", assessment.quote));
    for (const passage of paper.passages || []) {
      section.append(element("h4", passage.location), element("p", passage.text));
    }
    $("chart").append(section);
  }
}

function addPicker(json) {
  const old = $("local-file");
  if (old) old.remove();
  const label = element("label", json ? "Open review JSON " : "Open screening CSV ");
  label.id = "local-file";
  const input = element("input");
  input.type = "file";
  input.accept = json ? ".json" : ".csv";
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    const request = generation;
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error("Choose a file smaller than 50 MB.");
      const content = await file.text();
      if (request !== generation) return;
      if (json) renderLiterature(JSON.parse(content));
      else {
        rows = parseCsv(content);
        changeMode("table");
        $("source").textContent = `Local file · ${file.name} · screening predictions`;
      }
      $("status").textContent = "";
    } catch (error) {
      if (request === generation) $("status").textContent = error.message;
    }
  });
  label.append(input);
  $("controls").append(label);
}

function changeMode(nextMode) {
  mode = nextMode;
  page = 0;
  for (const name of ["heat", "table"]) $(name).setAttribute("aria-pressed", String(mode === name));
  $("source").textContent = views[active].source;
  renderRows();
}

async function select(view) {
  const request = ++generation;
  active = view;
  rows = [];
  const config = views[view];
  document.querySelectorAll("[data-view]").forEach((button) => {
    if (button.dataset.view === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $("heading").textContent = config.title;
  $("description").textContent = config.description;
  $("source").textContent = config.source;
  $("chart").replaceChildren();
  $("status").textContent = "";
  $("search").value = "";
  $("paging").hidden = true;
  $("local-file")?.remove();
  $("lineages").hidden = view !== "formats";
  $("modes").hidden = ["literature", "formats"].includes(view);
  $("search-label").hidden = view === "literature";
  $("download").hidden = !config.url;
  if (view === "literature") {
    addPicker(true);
    $("chart").append(element("p", "Choose a JSON file from the literature review CLI."));
    return;
  }
  if (view === "screening") addPicker(false);
  changeMode(view === "formats" ? "table" : "heat");
  if (!config.url) return;
  $("download").href = config.url;
  $("status").textContent = "Loading data…";
  try {
    const response = await fetch(config.url);
    if (!response.ok) throw new Error("The dataset could not be loaded.");
    const data = parseCsv(await response.text());
    if (request !== generation) return;
    rows = data;
    if (view === "formats") {
      const names = new Set(rows.slice(1).map(row => row[0]));
      $("lineage").replaceChildren(...Array.from(names, name => new Option(name, name)));
      $("lineage").value = "All lineages";
    }
    $("status").textContent = "";
    renderRows();
  } catch (error) {
    if (request === generation) $("status").textContent = error.message;
  }
}

document.querySelectorAll("[data-view]").forEach((button) =>
  button.addEventListener("click", () => select(button.dataset.view)));
$("heat").addEventListener("click", () => changeMode("heat"));
$("table").addEventListener("click", () => changeMode("table"));
$("search").addEventListener("input", () => { page = 0; renderRows(); });
$("prev").addEventListener("click", () => { page--; renderRows(); });
$("next").addEventListener("click", () => { page++; renderRows(); });
$("lineage").addEventListener("change", () => { page = 0; renderRows(); });
select("formats");
