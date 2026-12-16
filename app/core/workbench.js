(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.data) throw new Error("core/registry.js and core/data_store.js must load before core/workbench.js.");

  const {el, icon, link, formatNum, escapeCsvCell, downloadText} = CME.ui;
  const APP_NAME = "Cancer Model Evaluation";
  const SELECTION_KEYS = ["selectedDisease", "selectedModelId", "shortlist"];
  const hasWindow = typeof window !== "undefined";

  // Every destination in the sidebar. A view shows one prototype, or a named subset of its modules.
  // `evidence` names the kind of data on the page so it is declared once, next to the title.
  const VIEWS = [
    {id: "search", group: "Explore", label: "Search", icon: "search", proto: "p5_local_copilot_hub",
      summary: "", evidence: []},
    {id: "cell-lines", group: "Explore", label: "Cell Lines", icon: "table", proto: "p1_audit_workbench",
      features: ["p1-coverage-cards", "p1-roster-shortlist"],
      summary: "82 childhood-cancer cell lines from the 2021 CRISPR study, with what is recorded for each.", evidence: ["measured"]},
    {id: "cancer-types", group: "Explore", label: "Cancer Types", icon: "layers", proto: "p7_cohort_explorer",
      features: ["p7-cancer-types"],
      summary: "Which datasets cover each cancer type, and where a dataset has nothing.", evidence: ["measured", "animal", "predicted"]},
    {id: "metastasis", group: "Analysis", label: "Metastasis", icon: "activity", proto: "p4_discovery_studio",
      features: ["p4-metastasis-tropism"], tools: true,
      summary: "How readily cancer cell lines colonised five organs in mice (MetMap 500).", evidence: ["animal"]},
    {id: "dependencies", group: "Analysis", label: "Gene Dependencies", icon: "scatter", proto: "p4_discovery_studio",
      features: ["p4-dependency-map"], tools: true,
      summary: "Cell lines placed by the genes they need to survive (CRISPR, DepMap 26Q1).", evidence: ["measured"]},
    {id: "drug-response", group: "Analysis", label: "Drug Response", icon: "pill", proto: "p4_discovery_studio",
      features: ["p4-drug-heatmap"], tools: true,
      summary: "Model-predicted drug sensitivity by cancer type. Not measured, not clinical.", evidence: ["predicted"]},
    {id: "connection-map", group: "Analysis", label: "Connection Map", icon: "share", proto: "p6_connection_map", tools: true,
      summary: "Cancer types linked by shared predicted drug hits. Links are associations, not causes.", evidence: ["predicted"]},
    {id: "culture", group: "Models", label: "Culture Data", icon: "flask", proto: "p3_trajectory_forecaster",
      summary: "Culture outcomes by format and the growth-media recipes behind them.", evidence: ["patient"]},
    {id: "comparison", group: "Models", label: "Comparison", icon: "columns", proto: "p7_cohort_explorer",
      features: ["p7-comparison"],
      summary: "Shortlisted cell lines side by side, record by record.", evidence: ["measured", "animal", "predicted"]},
    {id: "shortlist", group: "Models", label: "Shortlist", icon: "bookmark", proto: "p1_audit_workbench",
      features: ["p1-evidence-exporter"],
      summary: "Your saved cell lines, pre-study checks, and report export.", evidence: ["measured"]},
    {id: "sources", group: "Resources", label: "Data Sources", icon: "database", proto: "p8_resources",
      features: ["p8-data-sources"],
      summary: "Every dataset in the bundle, its scope, and a link to the original.", evidence: []},
    {id: "methodology", group: "Resources", label: "Methodology", icon: "book", proto: "p8_resources",
      features: ["p8-methodology"],
      summary: "How each number is produced, and what it cannot tell you.", evidence: []},
    {id: "patient-guide", group: "Resources", label: "Patient Guide", icon: "users", proto: "p2_rare_cancer_navigator",
      summary: "A plain-language guide for patients and families.", evidence: []},
  ];
  const VIEW_BY_ID = new Map(VIEWS.map((v) => [v.id, v]));
  const availableViews = () => VIEWS.filter((v) => CME.getPrototype(v.proto));
  const defaultViewFor = (protoId) => availableViews().find((v) => v.proto === protoId) || null;

  // Plain data behind each chart: the accessible alternative and the CSV export read the same rows.
  const TABLES = {
    metastasis: (d) => ({
      name: "metastasis_by_cancer_type",
      caption: "Mean log10 metastatic potential in mice by cancer type (MetMap 500). Higher means more spread; about -4 means not detected.",
      columns: ["Cancer type", "Brain", "Lung", "Liver", "Bone", "Kidney", "All 5", "% lines spreading (all 5)", "Lines tested"],
      rows: d.metastasis.rows.map((r) => [r.cancerType, r.potentials.brain, r.potentials.lung, r.potentials.liver,
        r.potentials.bone, r.potentials.kidney, r.potentials.all5, r.pctMet.all5, r.nLines]),
    }),
    "drug-response": (d) => ({
      name: "predicted_drug_response",
      caption: `Predicted drug response z-scores by cancer type (model trained on GDSC2). Below ${CME.data.HIT_CUTOFF} counts as a predicted hit. Computer estimates, not measurements.`,
      columns: ["Cancer type", ...d.screening.drugs],
      rows: d.screening.rows.map((r) => [r.cancerType, ...r.values]),
      missing: "No estimate",
    }),
    dependencies: (d) => ({
      name: "dependency_map_points",
      caption: "Cell lines on the dependency map: PCA coordinates of DepMap 26Q1 CRISPR gene effects.",
      columns: ["DepMap ID", "Cell line", "Lineage", "Cancer type", "In 2021 pediatric study", "In verified catalog", "x", "y"],
      rows: d.embedding.models.map((m) => [m.id, m.cellLine, m.lineage, m.disease, m.inPeddep ? "yes" : "no", m.inCatalog ? "yes" : "no", m.x, m.y]),
    }),
    "connection-map": (d) => ({
      name: "cancer_drug_links",
      caption: `Links on the connection map: cancer type and drug pairs with a predicted z-score below ${CME.data.HIT_CUTOFF}. A link is a shared prediction, not evidence that a drug works.`,
      columns: ["Cancer type", "Drug", "Predicted z-score"],
      rows: d.screening.rows.flatMap((r) => CME.data.predictedHits(r, d.screening.drugs).map((drug) => [r.cancerType, drug, r.scores[drug]])),
    }),
  };

  let loadedData = null;
  let activeHandles = [];
  let mountedKey = "";
  let refs = null;
  let booted = false;
  let searchItems = [];
  let searchResults = [];
  let searchActive = -1;

  const currentView = (st) => {
    const view = VIEW_BY_ID.get(st.view);
    return view && view.proto === st.activePrototype && CME.getPrototype(view.proto) ? view : null;
  };

  function navigate(viewId, extra = {}) {
    const view = VIEW_BY_ID.get(viewId);
    if (!view || !CME.getPrototype(view.proto)) return;
    setShell({nav: false, filters: false});
    CME.state.set({...extra, view: view.id, activePrototype: view.proto});
  }

  function unmountAll() {
    for (const h of activeHandles) {
      try {
        h.unmount();
      } catch {
        // Ignore teardown errors so all handles clean up.
      }
    }
    activeHandles = [];
  }

  /* ---------- Chart tools: data table, CSV, image export, full window ---------- */

  const csvOf = (table) => [table.columns, ...table.rows]
    .map((row) => row.map((cell) => escapeCsvCell(cell === null || cell === undefined ? "" : cell)).join(","))
    .join("\n");

  function renderDataTable(table) {
    const cell = (value) => {
      if (value === null || value === undefined || value === "") {
        return el("td", {className: "cme-cell-missing"}, table.missing || "No data");
      }
      return typeof value === "number" ? el("td", {className: "cme-cell-num"}, formatNum(value, 2)) : el("td", null, String(value));
    };
    return el("div", {className: "cme-table-wrap", tabindex: "0", role: "region", "aria-label": table.caption},
      el("table", {className: "cme-table"},
        el("caption", null, table.caption),
        el("thead", null, el("tr", null, ...table.columns.map((c) => el("th", {scope: "col"}, c)))),
        el("tbody", null, ...table.rows.map((row) => el("tr", null,
          el("th", {scope: "row"}, String(row[0])), ...row.slice(1).map(cell))))
      ));
  }

  // Copies the styles a chart gets from its stylesheet onto the copy, so the saved file looks like the screen.
  const SVG_STYLE_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "opacity",
    "font-family", "font-size", "font-weight", "text-anchor", "dominant-baseline", "visibility", "display"];

  function serializeSvg(svg) {
    const copy = svg.cloneNode(true);
    const from = [svg, ...svg.querySelectorAll("*")];
    const to = [copy, ...copy.querySelectorAll("*")];
    from.forEach((node, i) => {
      const cs = getComputedStyle(node);
      for (const prop of SVG_STYLE_PROPS) to[i].style.setProperty(prop, cs.getPropertyValue(prop));
    });
    const box = svg.getBoundingClientRect();
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("width", String(Math.round(box.width)));
    copy.setAttribute("height", String(Math.round(box.height)));
    copy.style.setProperty("background", getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#fff");
    return {text: new XMLSerializer().serializeToString(copy), width: box.width, height: box.height};
  }

  function mainGraphic(body) {
    const area = (node) => {
      const b = node.getBoundingClientRect();
      return b.width * b.height;
    };
    return [...body.querySelectorAll("svg, canvas")]
      .filter((node) => !node.closest("button") && area(node) > 40000)
      .sort((a, b) => area(b) - area(a))[0] || null;
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = el("a", {href: url, download: filename, hidden: true});
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function drugHeatmapSvg(data) {
    const drugs = data?.screening?.drugs || [];
    const rows = data?.screening?.rows || [];
    if (!drugs.length || !rows.length) return null;
    const cellW = 28;
    const cellH = 20;
    const leftW = 220;
    const topH = 82;
    const width = leftW + drugs.length * cellW + 16;
    const height = topH + rows.length * cellH + 34;
    const colorOf = (z) => {
      if (z === null || z === undefined || !Number.isFinite(z)) return ["#fdfcfa", "#55504a"];
      if (z < -0.75) return ["#1b4573", "#fdfcfa"];
      if (z < -0.25) return ["#2e6ba8", "#fdfcfa"];
      if (z < 0.25) return ["#cbe0f5", "#0f2942"];
      if (z < 0.75) return ["#ebf3fa", "#1e3a5f"];
      return ["#f8fafc", "#334155"];
    };
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="background:#fdfcfa;font-family:sans-serif">`];
    parts.push(`<text x="12" y="22" font-size="13" font-weight="600" fill="#242421">Predicted Drug Response (GDSC2 v8.5 z-scores; darker blue = stronger predicted effect)</text>`);
    drugs.forEach((d, c) => {
      const x = leftW + c * cellW + cellW / 2;
      const y = topH - 6;
      parts.push(`<text x="${x}" y="${y}" font-size="9" fill="#242421" text-anchor="start" transform="rotate(-45 ${x} ${y})">${esc(d)}</text>`);
    });
    rows.forEach((r, ri) => {
      const y = topH + ri * cellH;
      parts.push(`<text x="${leftW - 8}" y="${y + 13}" font-size="10" fill="#242421" text-anchor="end">${esc(r.cancerType)}</text>`);
      drugs.forEach((d, ci) => {
        const z = r.scores[d];
        const [bg, fg] = colorOf(z);
        const x = leftW + ci * cellW;
        parts.push(`<rect x="${x}" y="${y}" width="${cellW - 1}" height="${cellH - 1}" fill="${bg}" stroke="#dedcd4" stroke-width="0.5"/>`);
        parts.push(`<text x="${x + cellW / 2 - 0.5}" y="${y + 13}" font-size="8" fill="${fg}" text-anchor="middle">${esc(formatNum(z, 2))}</text>`);
      });
    });
    parts.push(`<text x="12" y="${height - 10}" font-size="9" fill="#66655f">Computer estimates for lab-grown cell lines only; not clinical evidence.</text></svg>`);
    return { text: parts.join(""), width, height };
  }

  function exportImage(body, name, kind, status, data) {
    const graphic = mainGraphic(body);
    let svgBundle = null;
    if (!graphic && name === "drug-response") svgBundle = drugHeatmapSvg(data);
    if (!graphic && !svgBundle) {
      status.textContent = "No chart is showing to save. The data table and CSV hold the same values.";
      return;
    }
    const saved = (ext) => { status.textContent = `Saved ${name}.${ext}`; };
    if (graphic?.localName === "canvas") {
      graphic.toBlob((blob) => {
        if (!blob) return;
        saveBlob(blob, `${name}.png`);
        saved("png");
      });
      return;
    }
    const {text, width, height} = svgBundle || serializeSvg(graphic);
    if (kind === "svg") {
      saveBlob(new Blob([text], {type: "image/svg+xml"}), `${name}.svg`);
      saved("svg");
      return;
    }
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = el("canvas", {width: Math.round(width * scale), height: Math.round(height * scale)});
      const g = canvas.getContext("2d");
      g.scale(scale, scale);
      g.drawImage(img, 0, 0, width, height);
      canvas.toBlob((blob) => {
        if (!blob) return;
        saveBlob(blob, `${name}.png`);
        saved("png");
      });
    };
    img.onerror = () => { status.textContent = "This browser could not convert the chart to PNG. SVG export still works."; };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
  }

  function chartTools(view, card, body, data) {
    const makeTable = TABLES[view.id];
    const status = el("span", {className: "cme-tools-status", role: "status"});
    const tablePanel = el("div", {className: "cme-data-panel", hidden: true});
    const toolBtn = (label, iconName, text, onClick, extra = {}) => el("button", {
      type: "button", className: "cme-tool-btn", title: label, "aria-label": label, onClick, ...extra,
    }, icon(iconName, 14), el("span", null, text));
    const tableBtn = makeTable ? toolBtn("Show the data as a table", "table", "Data table", () => {
      const open = tablePanel.hidden;
      if (open && !tablePanel.firstChild) tablePanel.appendChild(renderDataTable(makeTable(data)));
      tablePanel.hidden = !open;
      tableBtn.setAttribute("aria-expanded", String(open));
      if (open) tablePanel.scrollIntoView?.({block: "nearest", behavior: "smooth"});
    }, {"aria-expanded": "false"}) : null;
    const maxBtn = toolBtn("Expand to full window", "maximize", "Full window", () => {
      const on = card.dataset.maximized !== "true";
      card.dataset.maximized = String(on);
      maxBtn.setAttribute("aria-pressed", String(on));
      maxBtn.lastChild.textContent = on ? "Exit full window" : "Full window";
      if (hasWindow && typeof Event === "function") window.dispatchEvent(new Event("resize"));
    }, {"aria-pressed": "false", dataset: {role: "maximize"}});
    const bar = el("div", {className: "cme-tools", role: "toolbar", "aria-label": `${view.label} chart tools`},
      status,
      tableBtn,
      makeTable ? toolBtn("Download the data as CSV", "download", "CSV", () => {
        const table = makeTable(data);
        downloadText(`${table.name}.csv`, csvOf(table), "text/csv");
        status.textContent = `Saved ${table.name}.csv`;
      }) : null,
      toolBtn("Save the chart as SVG", "download", "SVG", () => exportImage(body, view.id, "svg", status, data)),
      toolBtn("Save the chart as PNG", "download", "PNG", () => exportImage(body, view.id, "png", status, data)),
      maxBtn
    );
    return {bar, tablePanel};
  }

  /* ---------- Stage ---------- */

  function renderPrototype(proto, data, view) {
    const wanted = view?.features ? new Set(view.features) : null;
    const slots = el("div", {className: "cme-slots-container", dataset: {layout: proto.layout}});
    for (const slotDef of proto.slots) {
      const entries = proto.defaultFeatures.filter((item) => item.slot === slotDef.id && (!wanted || wanted.has(item.featureId)));
      if (!entries.length) continue;
      const region = el("div", {className: `cme-slot-region cme-slot-${slotDef.id}`, dataset: {slotId: slotDef.id}});
      for (const entry of entries) {
        const body = el("div", {className: "cme-module-body"});
        const card = el("article", {className: "cme-module-card", dataset: {featureId: entry.featureId}});
        activeHandles.push(CME.mountFeature(entry.featureId, body, {prototypeId: proto.id, data}));
        if (view?.tools) {
          const {bar, tablePanel} = chartTools(view, card, body, data);
          card.append(bar, body, tablePanel);
        } else {
          card.appendChild(body);
        }
        region.appendChild(card);
      }
      slots.appendChild(region);
    }
    const EV = CME.data.EVIDENCE;
    let head = null;
    if (!view) {
      head = el("header", {className: "cme-proto-hero"},
        el("h2", {className: "cme-proto-title"}, proto.name),
        el("p", {className: "cme-proto-tagline"}, proto.tagline));
    } else if (view.summary) {
      head = el("header", {className: "cme-view-head"},
        ...view.evidence.map((key) => el("span", {className: "cme-ev-tag", dataset: {ev: key}}, EV[key].label)),
        el("p", {className: "cme-view-summary"}, view.summary));
    }
    return el("section", {
      className: `cme-proto-shell proto-${proto.id}`,
      dataset: {prototypeId: proto.id, view: view?.id || ""},
    },
    head,
    slots,
    el("footer", {className: "cme-evidence-notice", dataset: {evidenceNotice: "true"}},
      el("p", {className: "cme-research-use"}, icon("info", 14),
        el("span", null, "Research use only. Laboratory and computational data, not patient outcomes and not medical advice.")),
      el("details", {className: "cme-scope"},
        el("summary", null, "Scope and limits of this view"),
        view ? el("p", null, proto.tagline) : null,
        el("p", null, proto.evidenceDisclaimer))
    ));
  }

  /* ---------- Sidebar ---------- */

  function buildNav() {
    const groups = [];
    for (const view of availableViews()) {
      let group = groups.find((g) => g.name === view.group);
      if (!group) groups.push(group = {name: view.group, views: []});
      group.views.push(view);
    }
    refs.navButtons = new Map();
    refs.navHost.replaceChildren(...groups.map((group) => el("div", {className: "cme-nav-group"},
      el("div", {className: "cme-nav-label", id: `cme-nav-${group.name}`}, group.name),
      el("ul", {className: "cme-nav-list", "aria-labelledby": `cme-nav-${group.name}`},
        ...group.views.map((view) => {
          const count = view.id === "shortlist" ? el("span", {className: "cme-nav-count", hidden: true}) : null;
          const button = el("button", {
            type: "button", className: "cme-nav-item", title: view.label, dataset: {view: view.id},
            onClick: () => navigate(view.id),
          }, icon(view.icon, 16), el("span", {className: "cme-nav-text"}, view.label), count);
          refs.navButtons.set(view.id, {button, count});
          return el("li", null, button);
        })))));
  }

  // Arrow keys walk the sidebar like a menu; Home and End jump to its ends.
  function onNavKeydown(ev) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const buttons = [...refs.navButtons.values()].map((entry) => entry.button);
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    ev.preventDefault();
    const next = ev.key === "Home" ? 0 : ev.key === "End" ? buttons.length - 1
      : (at + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  /* ---------- Global search ---------- */

  function buildSearchIndex(data) {
    const items = availableViews().map((v) => ({kind: "View", label: v.label, detail: v.group, key: v.label.toLowerCase(), view: v.id}));
    for (const d of data.allDiseases) items.push({kind: "Cancer type", label: d, detail: "", key: d.toLowerCase(), disease: d});
    const seen = new Set();
    for (const m of data.audit.models) {
      seen.add(m.id);
      items.push({kind: "Cell line", label: m.name, detail: `${m.id} · ${m.disease} · 2021 study`, key: `${m.name} ${m.id}`.toLowerCase(), model: m.id, roster: true});
    }
    for (const m of data.embedding.models) {
      if (seen.has(m.id)) continue;
      items.push({kind: "Cell line", label: m.cellLine, detail: `${m.id} · ${m.disease}`, key: `${m.cellLine} ${m.id}`.toLowerCase(), model: m.id});
    }
    for (const drug of data.screening.drugs) items.push({kind: "Drug", label: drug, detail: "Predicted response", key: drug.toLowerCase(), drug});
    return items;
  }

  function findMatches(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const squash = (s) => s.replace(/[^a-z0-9]/g, "");
    const qs = squash(q);
    const out = [];
    for (const kind of ["Cancer type", "Cell line", "Drug", "View"]) {
      const hits = [];
      for (const item of searchItems) {
        if (item.kind !== kind) continue;
        const at = item.key.indexOf(q);
        const rank = at === 0 ? 0 : at > 0 ? 1 : (qs.length > 1 && squash(item.key).includes(qs) ? 2 : -1);
        if (rank >= 0) hits.push({item, rank});
      }
      hits.sort((a, b) => a.rank - b.rank || a.item.label.length - b.item.label.length);
      out.push(...hits.slice(0, 5).map((h) => h.item));
    }
    out.push({kind: "Question", label: `Ask: “${query.trim()}”`, detail: "Search all datasets", question: query.trim()});
    return out;
  }

  function renderSearchResults() {
    const {searchList, searchInput} = refs;
    const open = searchResults.length > 0;
    searchList.hidden = !open;
    searchInput.setAttribute("aria-expanded", String(open));
    if (searchActive >= 0) searchInput.setAttribute("aria-activedescendant", `cme-search-opt-${searchActive}`);
    else searchInput.removeAttribute("aria-activedescendant");
    let lastKind = "";
    const nodes = [];
    searchResults.forEach((item, i) => {
      if (item.kind !== lastKind) {
        nodes.push(el("li", {className: "cme-search-kind", role: "presentation"}, item.kind === "Question" ? "Ask" : `${item.kind}s`));
        lastKind = item.kind;
      }
      nodes.push(el("li", {
        id: `cme-search-opt-${i}`, role: "option", className: "cme-search-opt", "aria-selected": String(i === searchActive),
        onMousedown: (ev) => {
          ev.preventDefault();
          chooseResult(item);
        },
      }, el("span", {className: "cme-search-opt-label"}, item.label), item.detail ? el("span", {className: "cme-search-opt-detail"}, item.detail) : null));
    });
    searchList.replaceChildren(...nodes);
  }

  function closeSearch(clear = false) {
    searchResults = [];
    searchActive = -1;
    if (clear) refs.searchInput.value = "";
    renderSearchResults();
  }

  function chooseResult(item) {
    const here = currentView(CME.state.get())?.id || "";
    const neutral = ["search", "sources", "methodology", "patient-guide", ""].includes(here);
    closeSearch(true);
    if (item.view) navigate(item.view);
    else if (item.disease) {
      // A cancer type is a filter: keep the current chart when it can show it, otherwise open the coverage table.
      if (neutral || here === "comparison" || here === "shortlist") navigate("cancer-types", {selectedDisease: item.disease});
      else CME.state.set({selectedDisease: item.disease});
    } else if (item.model) {
      const patch = {selectedModelId: item.model, inspectorOpen: true};
      if (neutral) navigate(item.roster ? "cell-lines" : "dependencies", patch);
      else CME.state.set(patch);
    } else if (item.drug) {
      CME.pendingDrug = item.drug;
      navigate("drug-response");
      if (hasWindow && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("cme:focus-drug", {detail: {drug: item.drug}}));
    } else if (item.question) {
      CME.pendingQuestion = item.question;
      navigate("search");
      if (hasWindow && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("cme:ask", {detail: {question: item.question}}));
    }
    refs.searchInput.blur?.();
  }

  function onSearchKeydown(ev) {
    if (ev.key === "Escape") {
      closeSearch(!searchResults.length);
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (!searchResults.length && loadedData) searchResults = findMatches(refs.searchInput.value);
      const pick = searchResults[searchActive >= 0 ? searchActive : 0];
      if (pick) chooseResult(pick);
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    ev.preventDefault();
    if (!searchResults.length) return;
    const n = searchResults.length;
    searchActive = ev.key === "ArrowDown" ? (searchActive + 1) % n : (searchActive - 1 + n) % n;
    renderSearchResults();
    document.getElementById(`cme-search-opt-${searchActive}`)?.scrollIntoView?.({block: "nearest"});
  }

  /* ---------- Model inspector ---------- */

  const STATUS_TEXT = {available: "Recorded", negative: "Checked, not found", missing: "No data"};

  function renderInspector(st) {
    const {inspectorBody} = refs;
    const facts = loadedData ? CME.data.modelFacts(loadedData, st.selectedModelId) : null;
    if (!facts) {
      const unknownId = Boolean(st.selectedModelId && loadedData);
      inspectorBody.replaceChildren(el("div", {className: "cme-empty"},
        el("strong", null, unknownId ? "No record for this ID" : "No cell line selected"),
        el("p", null, unknownId
          ? `${st.selectedModelId} is not in the bundled datasets.`
          : "Choose a row in Cell Lines, a point on the dependency map, or search by name or DepMap ID.")));
      return;
    }
    const EV = CME.data.EVIDENCE;
    const onList = st.shortlist.includes(facts.id);
    const pct = Math.round((facts.available / facts.total) * 100);
    inspectorBody.replaceChildren(
      el("div", {className: "cme-insp-identity"},
        el("h3", {className: "cme-insp-name"}, facts.name),
        el("p", {className: "cme-insp-sub"}, [facts.disease, facts.lineage].filter(Boolean).join(" · ") || "Cancer type not recorded")),
      el("div", {className: "cme-insp-actions"},
        el("button", {type: "button", className: "cme-btn cme-btn-secondary", "aria-pressed": String(onList),
          onClick: () => CME.state.toggleShortlist(facts.id)}, icon(onList ? "minus" : "plus", 14), onList ? "Remove from shortlist" : "Add to shortlist"),
        el("button", {type: "button", className: "cme-btn cme-btn-secondary",
          onClick: () => {
            if (!onList) CME.state.toggleShortlist(facts.id);
            navigate("comparison");
          }}, icon("columns", 14), "Compare")),
      el("section", {className: "cme-insp-section"},
        el("h4", null, "Identifiers"),
        el("dl", {className: "cme-insp-dl"},
          el("dt", null, "DepMap ID"), el("dd", {className: "cme-mono"}, facts.id),
          el("dt", null, "Annotation release"), el("dd", null, facts.annotationRelease ? `DepMap ${facts.annotationRelease}` : "Not recorded"),
          el("dt", null, "Cell bank code"), el("dd", null, facts.repository || "Not checked"),
          el("dt", null, "2021 pediatric study"), el("dd", null, facts.inRoster ? "Included" : "Not included"))),
      el("section", {className: "cme-insp-section"},
        el("h4", null, "Data completeness"),
        el("div", {className: "cme-meter", role: "img", "aria-label": `${facts.available} of ${facts.total} record types have data`},
          el("span", {style: `width:${pct}%`})),
        el("p", {className: "cme-insp-note"}, `${facts.available} of ${facts.total} record types have data. “No data” means not measured or not recorded. It is not a negative result.`)),
      el("section", {className: "cme-insp-section"},
        el("h4", null, "Available measurements"),
        el("ul", {className: "cme-insp-measures"}, ...facts.measurements.map((m) => el("li", {dataset: {status: m.status}},
          el("div", {className: "cme-insp-measure-head"},
            el("span", {className: "cme-insp-measure-label"}, m.label),
            el("span", {className: "cme-status", dataset: {status: m.status}}, STATUS_TEXT[m.status])),
          el("p", {className: "cme-insp-measure-value"}, m.value),
          el("div", {className: "cme-insp-measure-meta"},
            m.status === "missing" ? null : el("span", {className: "cme-ev-tag", dataset: {ev: m.category}}, EV[m.category].label),
            el("span", {className: "cme-insp-scope"}, m.scope)))))),
      el("section", {className: "cme-insp-section"},
        el("h4", null, "Sources"),
        el("ul", {className: "cme-insp-sources"}, ...facts.sources.map((s) => el("li", null, link(s.label, s.url)))))
    );
  }

  /* ---------- Header ---------- */

  function renderHeader(st) {
    const view = currentView(st) || defaultViewFor(st.activePrototype);
    for (const [id, entry] of refs.navButtons) {
      if (view && id === view.id) entry.button.setAttribute("aria-current", "page");
      else entry.button.removeAttribute("aria-current");
      if (entry.count) {
        entry.count.textContent = st.shortlist.length ? String(st.shortlist.length) : "";
        entry.count.hidden = !st.shortlist.length;
      }
    }
    refs.crumbGroup.textContent = view ? view.group : "";
    refs.title.textContent = view ? view.label : (CME.getPrototype(st.activePrototype)?.shortLabel || APP_NAME);
    if (typeof document !== "undefined") document.title = `${refs.title.textContent} · ${APP_NAME}`;

    const {diseaseSelect} = refs;
    if (loadedData && diseaseSelect.options.length <= 1) {
      diseaseSelect.append(...loadedData.allDiseases.map((d) => el("option", {value: d}, d)));
    }
    // Views can set a source-specific spelling ("Ewing's Sarcoma"); show the listed equivalent.
    const listed = loadedData?.allDiseases || [];
    const wanted = st.selectedDisease || "";
    const key = (name) => CME.data.normalizeDisease(name).replace(/\bewings\b/g, "ewing").replace(/ cancer$/, "");
    const shown = listed.includes(wanted) ? wanted : (listed.find((d) => key(d) === key(wanted)) || wanted);
    diseaseSelect.value = shown;
    if (loadedData && diseaseSelect.value !== shown) {
      diseaseSelect.append(el("option", {value: shown}, shown));
      diseaseSelect.value = shown;
    }
    refs.diseaseClear.hidden = !wanted;

    const facts = loadedData ? CME.data.modelFacts(loadedData, st.selectedModelId) : null;
    refs.modelChipText.textContent = facts ? facts.name : (st.selectedModelId || "No cell line");
    refs.modelChip.setAttribute("title", facts ? `${facts.name} · ${facts.id}. Show or hide details ( ] )` : "Show or hide the cell line inspector ( ] )");
    refs.modelChip.dataset.empty = String(!st.selectedModelId);
    refs.modelChip.setAttribute("aria-expanded", String(Boolean(st.inspectorOpen)));
    refs.root.dataset.inspector = st.inspectorOpen ? "open" : "closed";
    refs.root.dataset.sidebar = st.sidebarCollapsed ? "collapsed" : "open";
    refs.collapseBtn.setAttribute("aria-expanded", String(!st.sidebarCollapsed));
    refs.collapseBtn.setAttribute("title", st.sidebarCollapsed ? "Expand sidebar ( [ )" : "Collapse sidebar ( [ )");
    renderInspector(st);
  }

  function setShell(patch) {
    if (!refs) return;
    if ("nav" in patch) refs.root.dataset.nav = patch.nav ? "open" : "closed";
    if ("filters" in patch) {
      refs.root.dataset.filters = patch.filters ? "open" : "closed";
      refs.filtersBtn.setAttribute("aria-expanded", String(Boolean(patch.filters)));
    }
  }

  function renderStage(forceRebuild = false, prev = null) {
    if (!refs || !loadedData) return;
    const st = CME.state.get();
    if (!CME.getPrototype(st.activePrototype)) {
      const first = availableViews()[0];
      if (first) CME.state.set({view: first.id, activePrototype: first.proto});
      return;
    }
    // A saved or linked view names its own prototype.
    const named = VIEW_BY_ID.get(st.view);
    if (named && named.proto !== st.activePrototype && CME.getPrototype(named.proto)) {
      CME.state.set({view: named.id, activePrototype: named.proto});
      return;
    }
    renderHeader(st);
    const view = currentView(st);
    const key = view ? `view:${view.id}` : `proto:${st.activePrototype}`;

    if (!forceRebuild && mountedKey === key && activeHandles.length) {
      // Only modules that read the shared selection need to refresh, and only when it changed.
      const changed = SELECTION_KEYS.filter((k) => !prev || JSON.stringify(prev[k]) !== JSON.stringify(st[k]));
      if (changed.length) {
        for (const handle of activeHandles) handle.update({data: loadedData, changed});
      }
      return;
    }
    const switched = Boolean(mountedKey) && mountedKey !== key;
    mountedKey = key;
    unmountAll();
    refs.stage.replaceChildren(renderPrototype(CME.getPrototype(st.activePrototype), loadedData, view));
    // A new view starts at its top, not at the previous view's scroll offset.
    if (switched) {
      refs.main.scrollTop = 0;
      if (hasWindow && typeof window.scrollTo === "function") window.scrollTo(0, 0);
    }
  }

  // The registry reads the URL hash only at startup; keep following it for Back, Forward, and pasted links.
  function applyHash() {
    const raw = location.hash.slice(1);
    const cur = CME.state.get();
    const patch = {};
    if (raw.includes("=")) {
      const params = new URLSearchParams(raw);
      const view = VIEW_BY_ID.get(params.get("view"));
      if (view && CME.getPrototype(view.proto)) {
        patch.view = view.id;
        patch.activePrototype = view.proto;
      } else if (CME.getPrototype(params.get("proto"))) {
        const fallback = defaultViewFor(params.get("proto"));
        patch.activePrototype = params.get("proto");
        patch.view = fallback ? fallback.id : "";
      }
      patch.selectedDisease = params.get("disease") || "";
      patch.selectedModelId = params.get("model") || "";
    } else if (CME.getPrototype(raw)) {
      const fallback = defaultViewFor(raw);
      patch.activePrototype = raw;
      patch.view = fallback ? fallback.id : "";
    }
    for (const k of Object.keys(patch)) if (patch[k] === cur[k]) delete patch[k];
    if (Object.keys(patch).length) CME.state.set(patch);
  }

  function onGlobalKeydown(ev) {
    const target = ev.target;
    const typing = target && (["input", "textarea", "select"].includes(target.localName) || target.isContentEditable);
    if (ev.key === "Escape") {
      const maxBtn = refs.stage.querySelector('[data-role="maximize"][aria-pressed="true"]');
      if (maxBtn) maxBtn.click();
      else if (refs.root.dataset.nav === "open" || refs.root.dataset.filters === "open") setShell({nav: false, filters: false});
      else if (hasWindow && window.innerWidth < 1280 && CME.state.get().inspectorOpen) CME.state.set({inspectorOpen: false});
      return;
    }
    if (typing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === "/") {
      ev.preventDefault();
      refs.searchInput.focus();
      refs.searchInput.select?.();
    } else if (ev.key === "[") {
      CME.state.set({sidebarCollapsed: !CME.state.get().sidebarCollapsed});
    } else if (ev.key === "]") {
      CME.state.set({inspectorOpen: !CME.state.get().inspectorOpen});
    }
  }

  function buildShell(root) {
    const navHost = el("nav", {className: "cme-nav", "aria-label": "Views", onKeydown: onNavKeydown});
    const collapseBtn = el("button", {
      type: "button", className: "cme-icon-btn cme-collapse-btn", "aria-label": "Collapse or expand the sidebar", "aria-controls": "cme-sidebar",
      onClick: () => {
        if (refs.root.dataset.nav === "open") setShell({nav: false});
        else CME.state.set({sidebarCollapsed: !CME.state.get().sidebarCollapsed});
      },
    }, icon("panelLeft", 16));
    const sidebar = el("aside", {className: "cme-sidebar", id: "cme-sidebar"},
      el("div", {className: "cme-brand-wrap"},
        el("span", {className: "cme-logo", "aria-hidden": "true"}, el("i"), el("i"), el("i"), el("i")),
        el("div", {className: "cme-brand-text"},
          el("div", {className: "cme-brand-title"}, "CME"),
          el("div", {className: "cme-brand-sub"}, "Cancer Model Evaluation")),
        collapseBtn),
      navHost,
      el("details", {className: "cme-local"},
        el("summary", {title: "Runs in this browser. Nothing is uploaded."}, icon("shield", 16), el("span", {className: "cme-local-text"}, "Local processing")),
        el("p", null, "Search, filters, and exports run in this browser on the bundled public data. Nothing you type or select is uploaded. Your selection and shortlist are saved only in this browser's storage."))
    );

    const searchInput = el("input", {
      type: "search", className: "cme-search-input", placeholder: "Search cell lines, cancer types, drugs, or ask a question",
      autocomplete: "off", spellcheck: "false", role: "combobox", "aria-label": "Search everything",
      "aria-expanded": "false", "aria-controls": "cme-search-list", "aria-autocomplete": "list",
      onInput: () => {
        searchResults = loadedData ? findMatches(searchInput.value) : [];
        searchActive = searchResults.length ? 0 : -1;
        renderSearchResults();
      },
      onKeydown: onSearchKeydown,
      onFocus: () => {
        if (searchInput.value.trim() && loadedData) {
          searchResults = findMatches(searchInput.value);
          searchActive = 0;
          renderSearchResults();
        }
      },
      onBlur: () => closeSearch(false),
    });
    const searchList = el("ul", {className: "cme-search-list", id: "cme-search-list", role: "listbox", "aria-label": "Search results", hidden: true});
    const search = el("div", {className: "cme-search", role: "search"},
      icon("search", 15), searchInput, el("kbd", {className: "cme-kbd", "aria-hidden": "true"}, "/"), searchList);

    const diseaseSelect = el("select", {
      "aria-label": "Filter every view by cancer type", className: "cme-filter-select",
      onChange: (ev) => CME.state.set({selectedDisease: ev.target.value}),
    }, el("option", {value: ""}, "All cancer types"));
    const diseaseClear = el("button", {
      type: "button", className: "cme-icon-btn", "aria-label": "Clear the cancer type filter", title: "Clear the cancer type filter", hidden: true,
      onClick: () => CME.state.set({selectedDisease: ""}),
    }, icon("x", 14));
    const modelChipText = el("span", {className: "cme-chip-text"});
    const modelChip = el("button", {
      type: "button", className: "cme-chip", "aria-controls": "cme-inspector",
      onClick: () => {
        setShell({filters: false});
        CME.state.set({inspectorOpen: !CME.state.get().inspectorOpen});
      },
    }, icon("panelRight", 15), modelChipText);
    const filtersBtn = el("button", {
      type: "button", className: "cme-icon-btn cme-filters-btn", "aria-label": "Filters and selection", "aria-expanded": "false",
      onClick: () => setShell({filters: refs.root.dataset.filters !== "open"}),
    }, icon("layers", 16));
    const crumbGroup = el("span", {className: "cme-crumb-group"});
    const title = el("h1", {className: "cme-topbar-title"});
    const topbar = el("header", {className: "cme-topbar"},
      el("button", {type: "button", className: "cme-icon-btn cme-menu-btn", "aria-label": "Open navigation", "aria-controls": "cme-sidebar",
        onClick: () => setShell({nav: true})}, icon("menu", 18)),
      el("div", {className: "cme-crumbs"}, crumbGroup, title),
      search,
      el("div", {className: "cme-topbar-filters"},
        el("div", {className: "cme-filter"}, diseaseSelect, diseaseClear),
        modelChip),
      filtersBtn
    );

    const stageStatus = el("div", {className: "cme-stage-status", role: "status"}, "Loading research data…");
    const stage = el("div", {id: "cme-workbench-stage"});
    const main = el("main", {className: "cme-workbench-main", id: "main-content", tabindex: "-1"}, stageStatus, stage);
    const inspectorBody = el("div", {className: "cme-inspector-body"});
    const inspector = el("aside", {className: "cme-inspector", id: "cme-inspector", "aria-label": "Cell line details"},
      el("div", {className: "cme-inspector-head"},
        el("h2", null, "Cell line"),
        el("button", {type: "button", className: "cme-icon-btn", "aria-label": "Close the cell line inspector", title: "Close ( ] )",
          onClick: () => CME.state.set({inspectorOpen: false})}, icon("x", 16))),
      inspectorBody);
    const scrim = el("div", {className: "cme-scrim", onClick: () => {
      setShell({nav: false, filters: false});
      if (hasWindow && window.innerWidth < 1280) CME.state.set({inspectorOpen: false});
    }});
    const skipLink = el("a", {
      className: "cme-skip-link",
      href: "#main-content",
      // Focus the content directly; following the href would overwrite the view hash.
      onClick: (ev) => {
        ev.preventDefault();
        main.focus();
      },
    }, "Skip to main content");

    const layout = el("div", {className: "cme-app-layout", dataset: {nav: "closed", filters: "closed"}},
      sidebar, el("div", {className: "cme-main-col"}, topbar, main), inspector, scrim);
    root.replaceChildren(skipLink, layout);
    refs = {root: layout, navHost, navButtons: new Map(), collapseBtn, searchInput, searchList, diseaseSelect, diseaseClear,
      modelChip, modelChipText, filtersBtn, crumbGroup, title, stageStatus, stage, main, inspectorBody};
    buildNav();
    renderHeader(CME.state.get());
  }

  function showLoadError(err, retry) {
    refs.stageStatus.replaceChildren(el("div", {className: "cme-fault-card cme-load-error"},
      el("strong", null, "The research data could not be loaded."),
      el("p", {className: "cme-fault-msg"}, `Details: ${err?.message || err}`),
      el("div", {className: "cme-fault-actions"},
        el("button", {type: "button", className: "cme-btn cme-btn-secondary", onClick: retry}, "Retry")
      )
    ));
  }

  async function boot(rootEl) {
    const root = rootEl || (typeof document !== "undefined" ? document.getElementById("cme-workbench-root") : null);
    if (!root) return null;
    if (!booted) {
      // Narrow screens show the inspector as an overlay, so it starts closed there.
      if (hasWindow && window.innerWidth < 1280 && CME.state.get().inspectorOpen) CME.state.set({inspectorOpen: false});
      const start = CME.state.get();
      if (!currentView(start)) {
        const view = VIEW_BY_ID.get(start.view) || defaultViewFor(start.activePrototype) || availableViews()[0];
        if (view && CME.getPrototype(view.proto)) CME.state.set({view: view.id, activePrototype: view.proto});
      }
      buildShell(root);
      CME.state.subscribe((st, prev) => {
        // Before the data arrives only the shell can follow the state.
        if (loadedData) renderStage(false, prev);
        else renderHeader(st);
      });
      if (hasWindow && typeof window.addEventListener === "function") {
        window.addEventListener("hashchange", applyHash);
        window.addEventListener("popstate", applyHash);
        if (typeof window.matchMedia === "function") {
          const narrowMq = window.matchMedia("(max-width: 1279px)");
          narrowMq.addEventListener?.("change", (ev) => {
            if (ev.matches && CME.state.get().inspectorOpen) CME.state.set({inspectorOpen: false});
            if (!ev.matches) setShell({nav: false, filters: false});
          });
        }
      }
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("keydown", onGlobalKeydown);
      }
      booted = true;
    }
    try {
      refs.stageStatus.textContent = "Loading research data…";
      loadedData = await CME.data.loadAll();
      searchItems = buildSearchIndex(loadedData);
      refs.stageStatus.textContent = "";
      renderStage(true);
    } catch (err) {
      showLoadError(err, () => boot(root));
    }
    return {data: loadedData};
  }

  CME.workbench = {boot, renderStage, navigate, views: VIEWS, getMountedHandles: () => [...activeHandles]};

  if (typeof document !== "undefined" && document.getElementById("cme-workbench-root")) boot();
})();
