const byId = id => document.getElementById(id);
const modelSelect = byId("trajectory-model");
const message = byId("trajectory-message");
const basisLabels = {observation: "Lab observation", workflow: "Workflow update", release: "Public release"};
let records = [];
let modified = false;
let revision = 0;

function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function validate(row) {
  if (!row || !Object.hasOwn(basisLabels, row.basis) || !["pending", "verified"].includes(row.review)) {
    throw new Error("Each record needs a date basis and a pending or verified review status.");
  }
  for (const [key, limit] of Object.entries({model: 100, milestone: 200, source: 300})) {
    if (typeof row[key] !== "string" || !row[key].trim() || row[key].length > limit) {
      throw new Error("Each record needs a model ID, milestone and source within the form limits.");
    }
  }
  if (typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
      || Number.isNaN(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date) {
    throw new Error("Each record needs a valid calendar date in YYYY-MM-DD format.");
  }
  return {model: row.model.trim(), date: row.date, basis: row.basis, milestone: row.milestone.trim(),
    source: row.source.trim(), review: row.review};
}

function refresh(selected = modelSelect.value) {
  const models = [...new Set(records.map(r => r.model))].sort();
  modelSelect.replaceChildren(...models.map(id => new Option(id, id)));
  if (models.includes(selected)) modelSelect.value = selected;
  modelSelect.disabled = !models.length;
  byId("trajectory-export").disabled = !models.length;
  byId("trajectory-empty").hidden = Boolean(models.length);
  const list = byId("trajectory-events");
  list.replaceChildren();
  const rows = records.filter(r => r.model === modelSelect.value).sort((a,b) => a.date.localeCompare(b.date));
  for (const record of rows) {
    const item = document.createElement("li");
    const toggle = node("button", record.review === "verified" ? "Mark pending" : "Mark source verified");
    toggle.onclick = () => {
      record.review = record.review === "verified" ? "pending" : "verified";
      modified = true;
      revision++;
      refresh();
      message.textContent = "Review status updated. Export to keep your changes.";
    };
    item.append(node("small", record.date + " · " + basisLabels[record.basis]), node("h3", record.milestone),
      node("p", record.source), node("p", record.review === "verified" ? "Source verified" : "Pending review"), toggle);
    list.append(item);
  }
}
function replaceAllowed() {
  return !modified || window.confirm("Replace the current timeline? Export it first to keep your edits.");
}
modelSelect.onchange = () => refresh();
byId("trajectory-form").onsubmit = event => {
  event.preventDefault();
  try {
    const input = Object.fromEntries(new FormData(event.target));
    const record = validate({...input, review:"pending"});
    records.push(record);
    revision++;
    modified = true;
    event.target.reset();
    event.target.elements.model.value = record.model;
    refresh(record.model);
    message.textContent = "Milestone added. Review its source, then export your timeline.";
  } catch (error) { message.textContent = error.message; }
};
byId("trajectory-example").onclick = () => {
  if (!replaceAllowed()) return;
  revision++;
  records = [
    {date:"2026-01-08", basis:"workflow", milestone:"Expansion ticket opened", source:"Fictional work log, entry 1"},
    {date:"2026-01-21", basis:"observation", milestone:"Expansion recorded", source:"Fictional lab record, entry 2"},
    {date:"2026-02-14", basis:"release", milestone:"Screen results published", source:"Fictional release manifest, entry 3"},
  ].map(r => ({...r, model:"DEMO-01", review:"pending"}));
  modified = false;
  refresh();
  message.textContent = "Fictional example loaded. Its dates illustrate the three kinds of evidence.";
};
const fileInput = byId("trajectory-file");
byId("trajectory-import").onclick = () => { fileInput.value = ""; fileInput.click(); };
fileInput.onchange = async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const start = ++revision;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error("Choose a timeline file smaller than 4 MiB.");
    const data = JSON.parse(await file.text());
    if (data.schema !== "cme.timeline.v1" || !Array.isArray(data.records) || data.records.length > 10000) {
      throw new Error("Choose an exported CME timeline with at most 10,000 records.");
    }
    const imported = data.records.map(validate);
    if (start !== revision || !replaceAllowed()) return;
    records = imported;
    modified = false;
    refresh();
    message.textContent = imported.length + " milestones opened locally.";
  } catch (error) { if (start === revision) message.textContent = error.message; }
};
byId("trajectory-export").onclick = () => {
  const text = JSON.stringify({schema:"cme.timeline.v1", records}, null, 2);
  const url = URL.createObjectURL(new Blob([text], {type:"application/json"}));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "cme-timeline.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  modified = false;
  message.textContent = "Timeline export requested.";
};
addEventListener("beforeunload", event => {
  if (modified) { event.preventDefault(); event.returnValue = ""; }
});
