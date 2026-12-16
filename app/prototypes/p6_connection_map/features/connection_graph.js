(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("core/registry.js must load before p6_connection_map/features/connection_graph.js.");
  }

  const W = 840;
  const H = 620;
  const HIT_CUTOFF = -1; // Same cut-off as docs/SCREENING.md: below −1 counts as a predicted hit.
  const THRESHOLDS = [
    { value: 0.5, label: "Fairly alike (match of 0.5 or more)" },
    { value: 0.6, label: "Alike (match of 0.6 or more)" },
    { value: 0.7, label: "Very alike (match of 0.7 or more)" },
  ];

  // What each drug acts on, as labelled in the GDSC2 drug list (see docs/SCREENING.md).
  // Drugs without an entry have no target recorded in this project.
  const DRUG_TARGETS = {
    Venetoclax: { target: "BCL2", group: "BCL2 family (cell survival)" },
    ABT737: { target: "BCL2, BCL-XL, BCL-W", group: "BCL2 family (cell survival)" },
    Fludarabine: { target: "Antimetabolite", group: "DNA building blocks (antimetabolite)" },
    Nelarabine: { target: "Antimetabolite", group: "DNA building blocks (antimetabolite)" },
    Cytarabine: { target: "Antimetabolite", group: "DNA building blocks (antimetabolite)" },
    Leflunomide: { target: "Pyrimidine synthesis", group: "DNA building blocks (antimetabolite)" },
    Dabrafenib: { target: "BRAF", group: "BRAF gene" },
    SB590885: { target: "BRAF", group: "BRAF gene" },
    PD0325901: { target: "MEK1, MEK2", group: "MEK1 / MEK2 genes" },
    Trametinib: { target: "MEK1, MEK2", group: "MEK1 / MEK2 genes" },
    Niraparib: { target: "PARP1, PARP2", group: "PARP1 / PARP2 genes (DNA repair)" },
    Talazoparib: { target: "PARP1, PARP2", group: "PARP1 / PARP2 genes (DNA repair)" },
    Olaparib: { target: "PARP1, PARP2", group: "PARP1 / PARP2 genes (DNA repair)" },
    "MIRA-1": { target: "TP53", group: "TP53 gene (p53 pathway)" },
    GSK2830371: { target: "WIP1", group: "WIP1 gene" },
    "AMG-319": { target: "PI3K", group: "PI3K genes" },
    Oxaliplatin: { target: "DNA alkylating agent", group: "DNA damage" },
    Irinotecan: { target: "TOP1", group: "DNA damage" },
    Mitoxantrone: { target: "TOP2", group: "DNA damage" },
    EPZ5676: { target: "DOT1L", group: "DOT1L gene" },
    Palbociclib: { target: "CDK4, CDK6", group: "CDK4 / CDK6 genes (cell division)" },
    Lenalidomide: { target: "CRBN", group: "CRBN gene" },
  };

  function pearson(a, b) {
    const pairs = a.map((v, i) => [v, b[i]]).filter(([x, y]) => x !== null && y !== null);
    if (pairs.length < 3) return null;
    const meanA = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
    const meanB = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
    let num = 0;
    let da = 0;
    let db = 0;
    for (const [x, y] of pairs) {
      num += (x - meanA) * (y - meanB);
      da += (x - meanA) ** 2;
      db += (y - meanB) ** 2;
    }
    return da && db ? num / Math.sqrt(da * db) : null;
  }

  function buildModel(screening) {
    const drugs = screening?.drugs || [];
    const rows = screening?.rows || [];
    const cancers = rows.map((row) => ({
      id: `c:${row.cancerType}`,
      kind: "cancer",
      name: row.cancerType,
      row,
      hits: drugs.filter((d) => row.scores[d] !== null && row.scores[d] < HIT_CUTOFF)
        .sort((a, b) => row.scores[a] - row.scores[b]),
    }));
    const drugNodes = drugs.map((name) => ({
      id: `d:${name}`,
      kind: "drug",
      name,
      info: DRUG_TARGETS[name] || null,
      hitCancers: cancers.filter((c) => c.hits.includes(name))
        .sort((a, b) => a.row.scores[name] - b.row.scores[name]),
    }));
    const similarity = [];
    for (let i = 0; i < cancers.length; i += 1) {
      for (let j = i + 1; j < cancers.length; j += 1) {
        const r = pearson(cancers[i].row.values, cancers[j].row.values);
        if (r !== null) similarity.push({ a: cancers[i], b: cancers[j], r });
      }
    }
    similarity.sort((x, y) => y.r - x.r);
    const groups = Array.from(new Set(drugNodes.map((d) => d.info?.group).filter(Boolean))).sort();
    return { drugs, cancers, drugNodes, similarity, groups };
  }

  // Small deterministic force layout: linked nodes pull together, all nodes push apart.
  function layout(nodes, links) {
    nodes.forEach((n, i) => {
      const angle = (i / nodes.length) * Math.PI * 2;
      const radius = n.kind === "cancer" ? 270 : 170;
      n.x = W / 2 + Math.cos(angle) * radius;
      n.y = H / 2 + Math.sin(angle) * radius * 0.72;
    });
    for (let step = 0; step < 420; step += 1) {
      const cool = 1 - step / 420;
      for (const n of nodes) {
        n.fx = (W / 2 - n.x) * 0.004;
        n.fy = (H / 2 - n.y) * 0.007;
      }
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          const dist2 = Math.max(dx * dx + dy * dy, 60);
          const dist = Math.sqrt(dist2);
          const push = (a.kind === "cancer" && b.kind === "cancer" ? 16000 : 7000) / dist2;
          dx /= dist;
          dy /= dist;
          a.fx += dx * push;
          a.fy += dy * push;
          b.fx -= dx * push;
          b.fy -= dy * push;
        }
      }
      for (const link of links) {
        const dx = link.target.x - link.source.x;
        const dy = link.target.y - link.source.y;
        const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
        const rest = link.kind === "similar" ? 150 : 105;
        const pull = (dist - rest) * (link.kind === "similar" ? 0.02 : 0.008);
        link.source.fx += (dx / dist) * pull;
        link.source.fy += (dy / dist) * pull;
        link.target.fx -= (dx / dist) * pull;
        link.target.fy -= (dy / dist) * pull;
      }
      for (const n of nodes) {
        n.x = Math.min(W - 100, Math.max(100, n.x + Math.max(-12, Math.min(12, n.fx)) * cool * 3));
        n.y = Math.min(H - 30, Math.max(30, n.y + Math.max(-12, Math.min(12, n.fy)) * cool * 3));
      }
    }
  }

  CME.registerFeature({
    id: "p6-connection-graph",
    prototype: "p6_connection_map",
    title: "How cancer types connect through predicted drug effects",
    slot: "primary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      const { el, svgEl, formatNum } = ctx.ui;
      const model = buildModel(ctx.data?.screening);
      const nodes = [...model.cancers, ...model.drugNodes];
      const byId = new Map(nodes.map((n) => [n.id, n]));

      let threshold = 0.6;
      let selectedId = null;
      let hoverId = null;
      let groupFilter = "";
      let searchQuery = "";
      let showDrugNames = false;
      let zoom = 1;
      let pan = { x: 0, y: 0 };
      let links = [];
      let neighbours = new Map();
      let linkEls = [];
      const nodeEls = new Map();
      let drag = null;
      let panDrag = null;

      const score = (cancer, drug) => formatNum(cancer.row.scores[drug], 2);
      const actsOn = (drug) => (drug.info ? `acts on ${drug.info.target}` : "what it acts on is not recorded in this project");
      const targetText = (drug) => (drug.info ? drug.info.target : "not recorded in this project");

      function cancerForFocus(disease) {
        if (!disease) return null;
        const row = ctx.data?.findDiseaseRow?.(model.cancers.map((c) => c.row), disease);
        return row ? model.cancers.find((c) => c.row === row) : null;
      }

      function rebuildLinks() {
        links = [];
        for (const pair of model.similarity) {
          if (pair.r >= threshold) links.push({ kind: "similar", source: pair.a, target: pair.b, r: pair.r });
        }
        for (const drug of model.drugNodes) {
          for (const cancer of drug.hitCancers) links.push({ kind: "hit", source: cancer, target: drug });
        }
        neighbours = new Map(nodes.map((n) => [n.id, new Set()]));
        for (const link of links) {
          neighbours.get(link.source.id).add(link.target.id);
          neighbours.get(link.target.id).add(link.source.id);
        }
        layout(nodes, links);
      }

      const svg = svgEl("svg", {
        className: "p6-graph",
        viewBox: `0 0 ${W} ${H}`,
        role: "group",
        "aria-label": "Connection map of cancer types and drugs. Use Tab to move between dots and Enter to select one.",
      });
      const linkLayer = svgEl("g", { className: "p6-links" });
      const nodeLayer = svgEl("g", { className: "p6-nodes" });
      svg.append(linkLayer, nodeLayer);

      const detailHost = el("div", { className: "p6-detail", "aria-live": "polite" });
      const statusEl = el("p", { className: "p6-status" });

      function select(id) {
        selectedId = id === selectedId ? null : id;
        if (selectedId) groupFilter = "";
        groupSelect.value = groupFilter;
        paint();
        renderDetail();
      }

      function buildGraph() {
        linkEls = links.map((link) => {
          const line = svgEl("line", { className: `p6-link p6-link-${link.kind}` });
          linkLayer.append(line);
          return { link, line };
        });
        for (const node of nodes) {
          const isCancer = node.kind === "cancer";
          const label = isCancer
            ? `${node.name}, cancer type, ${node.hits.length} predicted drug hits`
            : `${node.name}, drug, acts on ${targetText(node)}, predicted hit in ${node.hitCancers.length} cancer types`;
          const group = svgEl("g", {
            className: `p6-node p6-node-${node.kind}`,
            tabindex: "0",
            role: "button",
            "aria-label": label,
            onPointerdown: (ev) => startDrag(ev, node),
            onPointerenter: () => { hoverId = node.id; paint(); },
            onPointerleave: () => { hoverId = null; paint(); },
            onFocus: () => { hoverId = node.id; paint(); },
            onBlur: () => { hoverId = null; paint(); },
            onKeydown: (ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                select(node.id);
              }
            },
          },
          svgEl("title", { textContent: label }),
          isCancer
            ? svgEl("circle", { r: 9 + Math.min(node.hits.length, 8) * 0.6 })
            : svgEl("rect", { x: -5, y: -5, width: 10, height: 10, rx: 2, transform: "rotate(45)" }),
          svgEl("text", { className: "p6-node-label", y: isCancer ? -15 : -11, "text-anchor": "middle", textContent: node.name }));
          nodeLayer.append(group);
          nodeEls.set(node.id, group);
        }
      }

      function clearGraph() {
        linkLayer.replaceChildren();
        nodeLayer.replaceChildren();
        nodeEls.clear();
        linkEls = [];
      }

      function applyViewBox() {
        const vw = W / zoom;
        const vh = H / zoom;
        const maxPanX = Math.max(0, (W - vw) / 2);
        const maxPanY = Math.max(0, (H - vh) / 2);
        pan.x = Math.max(-maxPanX, Math.min(maxPanX, pan.x));
        pan.y = Math.max(-maxPanY, Math.min(maxPanY, pan.y));
        const vx = (W - vw) / 2 + pan.x;
        const vy = (H - vh) / 2 + pan.y;
        svg.setAttribute("viewBox", `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`);
        if (zoomReadoutEl) zoomReadoutEl.textContent = `${Math.round(zoom * 100)}%`;
        svg.classList.toggle("is-zoomed", zoom > 1);
      }

      function setZoom(nextZoom) {
        zoom = Math.max(1, Math.min(3, nextZoom));
        if (zoom === 1) pan = { x: 0, y: 0 };
        applyViewBox();
      }

      function activeSet() {
        const focusId = hoverId || selectedId;
        if (focusId) return new Set([focusId, ...(neighbours.get(focusId) || [])]);
        const q = searchQuery.trim().toLowerCase();
        if (q) {
          const hits = new Set();
          for (const n of nodes) {
            if (n.name.toLowerCase().includes(q) || (n.info?.target || "").toLowerCase().includes(q)) {
              hits.add(n.id);
              for (const nb of (neighbours.get(n.id) || [])) hits.add(nb);
            }
          }
          return hits;
        }
        if (groupFilter) {
          const set = new Set();
          for (const drug of model.drugNodes) {
            if (drug.info?.group !== groupFilter) continue;
            set.add(drug.id);
            for (const cancer of drug.hitCancers) set.add(cancer.id);
          }
          return set;
        }
        return null;
      }

      function paint() {
        const active = activeSet();
        const focusId = hoverId || selectedId;
        for (const { link, line } of linkEls) {
          line.setAttribute("x1", link.source.x.toFixed(1));
          line.setAttribute("y1", link.source.y.toFixed(1));
          line.setAttribute("x2", link.target.x.toFixed(1));
          line.setAttribute("y2", link.target.y.toFixed(1));
          const on = !active || (focusId
            ? link.source.id === focusId || link.target.id === focusId
            : active.has(link.source.id) && active.has(link.target.id) && link.kind === "hit");
          line.setAttribute("class", `p6-link p6-link-${link.kind}${active ? (on ? " is-on" : " is-dim") : ""}`);
        }
        for (const node of nodes) {
          const group = nodeEls.get(node.id);
          if (!group) continue;
          group.setAttribute("transform", `translate(${node.x.toFixed(1)} ${node.y.toFixed(1)})`);
          const on = !active || active.has(node.id);
          const labelled = node.kind === "cancer" || showDrugNames || (active && on);
          group.setAttribute("class", [
            "p6-node",
            `p6-node-${node.kind}`,
            active ? (on ? "is-on" : "is-dim") : "",
            node.id === selectedId ? "is-selected" : "",
            labelled ? "" : "is-unlabelled",
          ].filter(Boolean).join(" "));
        }
        const similarCount = links.filter((l) => l.kind === "similar").length;
        const hitCount = links.length - similarCount;
        statusEl.textContent = `${model.cancers.length} cancer types · ${model.drugNodes.length} drugs · ${similarCount} cancer-to-cancer links · ${hitCount} predicted drug hits`;
      }

      function svgPoint(ev) {
        const box = svg.getBoundingClientRect();
        const vb = (svg.getAttribute("viewBox") || `0 0 ${W} ${H}`).split(/\s+/).map(Number);
        const [vx, vy, vw, vh] = vb.length === 4 ? vb : [0, 0, W, H];
        const scale = Math.min(box.width / vw, box.height / vh) || 1;
        return {
          x: vx + (ev.clientX - box.left - (box.width - vw * scale) / 2) / scale,
          y: vy + (ev.clientY - box.top - (box.height - vh * scale) / 2) / scale,
        };
      }

      function startDrag(ev, node) {
        ev.stopPropagation();
        drag = { node, moved: false, startX: ev.clientX, startY: ev.clientY };
        try {
          ev.currentTarget.setPointerCapture?.(ev.pointerId);
        } catch {
          // Pointer capture is a nicety; dragging still works without it.
        }
      }

      svg.addEventListener("pointerdown", (ev) => {
        if (zoom <= 1 || ev.button !== 0 || ev.target.closest?.(".p6-node")) return;
        panDrag = { x: ev.clientX, y: ev.clientY, px: pan.x, py: pan.y };
        svg.classList.add("is-panning");
      });

      function onPointerMove(ev) {
        if (panDrag) {
          const box = svg.getBoundingClientRect();
          const k = box.width ? (W / zoom) / box.width : 1;
          pan.x = panDrag.px - (ev.clientX - panDrag.x) * k;
          pan.y = panDrag.py - (ev.clientY - panDrag.y) * k;
          applyViewBox();
          return;
        }
        if (!drag) return;
        if (!drag.moved && Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 4) return;
        drag.moved = true;
        const point = svgPoint(ev);
        drag.node.x = Math.min(W - 20, Math.max(20, point.x));
        drag.node.y = Math.min(H - 14, Math.max(22, point.y));
        paint();
      }

      function onPointerUp() {
        if (panDrag) {
          panDrag = null;
          svg.classList.remove("is-panning");
          return;
        }
        if (!drag) return;
        const { node, moved } = drag;
        drag = null;
        if (!moved) select(node.id);
      }

      svg.addEventListener("wheel", (ev) => {
        if (!ev.ctrlKey && !ev.metaKey) return;
        ev.preventDefault?.();
        setZoom(zoom + (ev.deltaY < 0 ? 0.3 : -0.3));
      });
      svg.addEventListener("pointermove", onPointerMove);
      svg.addEventListener("pointerup", onPointerUp);
      svg.addEventListener("pointercancel", () => {
        drag = null;
        panDrag = null;
        svg.classList.remove("is-panning");
      });

      function nodeButton(node, extra) {
        return el("button", { type: "button", className: "p6-chip", dataset: { kind: node.kind }, onClick: () => select(node.id) },
          el("span", { className: "p6-chip-name" }, node.name),
          extra ? el("span", { className: "p6-chip-extra" }, extra) : null);
      }

      function renderCancerDetail(cancer) {
        const similar = model.similarity
          .filter((p) => p.a === cancer || p.b === cancer)
          .map((p) => ({ other: p.a === cancer ? p.b : p.a, r: p.r }))
          .filter((p) => p.r > 0)
          .slice(0, 5);
        const sharedRows = similar
          .map(({ other, r }) => ({ other, r, shared: cancer.hits.filter((d) => other.hits.includes(d)) }));
        const lowest = model.drugs.filter((d) => cancer.row.scores[d] !== null)
          .sort((a, b) => cancer.row.scores[a] - cancer.row.scores[b]).slice(0, 3);
        return [
          el("p", { className: "p6-detail-kicker" }, "Cancer type"),
          el("h3", { className: "p6-detail-title" }, cancer.name),
          el("h4", null, `Predicted drug hits (${cancer.hits.length} of ${model.drugs.length})`),
          cancer.hits.length
            ? el("ul", { className: "p6-list" }, ...cancer.hits.map((d) => el("li", null,
                nodeButton(byId.get(`d:${d}`), `score ${score(cancer, d)}`),
                el("span", { className: "p6-note" }, actsOn(byId.get(`d:${d}`))))))
            : el("p", { className: "p6-note" },
                `No drug scores below −1 for this cancer type. Its three lowest scores are ${lowest.map((d) => `${d} (${score(cancer, d)})`).join(", ")}.`),
          el("h4", null, "Cancer types with the most similar drug pattern"),
          el("p", { className: "p6-note" }, "A match of 1.00 would mean the two cancer types have the same pattern of estimated drug scores across all 25 drugs."),
          sharedRows.length
            ? el("ul", { className: "p6-list" }, ...sharedRows.map(({ other, r, shared }) => el("li", null,
                nodeButton(other, `match ${formatNum(r, 2)}`),
                el("span", { className: "p6-note" }, shared.length
                  ? `Both have predicted hits for: ${shared.join(", ")}`
                  : "No predicted hit in common"))))
            : el("p", { className: "p6-note" }, "No other cancer type has a similar pattern."),
          el("button", {
            type: "button",
            className: "p6-action",
            onClick: () => ctx.state.set({ selectedDisease: cancer.name }),
          }, `Use ${cancer.name} across the whole site`),
        ];
      }

      function renderDrugDetail(drug) {
        const ranked = model.cancers.filter((c) => c.row.scores[drug.name] !== null)
          .sort((a, b) => a.row.scores[drug.name] - b.row.scores[drug.name]);
        const sameGroup = drug.info ? model.drugNodes.filter((d) => d !== drug && d.info?.group === drug.info.group) : [];
        return [
          el("p", { className: "p6-detail-kicker" }, "Drug"),
          el("h3", { className: "p6-detail-title" }, drug.name),
          el("p", null, el("strong", null, "Acts on: "), targetText(drug),
            drug.info ? ` · group: ${drug.info.group}` : ""),
          el("h4", null, `Cancer types where it is a predicted hit (${drug.hitCancers.length} of ${model.cancers.length})`),
          drug.hitCancers.length
            ? el("ul", { className: "p6-list" }, ...drug.hitCancers.map((c) => el("li", null, nodeButton(c, `score ${score(c, drug.name)}`))))
            : el("p", { className: "p6-note" }, "No cancer type scores below −1 for this drug."),
          el("h4", null, "Five lowest scores for this drug"),
          el("ul", { className: "p6-list" }, ...ranked.slice(0, 5).map((c) => el("li", null, nodeButton(c, `score ${score(c, drug.name)}`)))),
          sameGroup.length ? el("h4", null, "Other drugs in the same group") : null,
          sameGroup.length ? el("div", { className: "p6-chip-row" }, ...sameGroup.map((d) => nodeButton(d))) : null,
        ];
      }

      function renderGroupDetail() {
        const drugs = model.drugNodes.filter((d) => d.info?.group === groupFilter);
        const cancers = model.cancers
          .map((c) => ({ c, shared: drugs.filter((d) => c.hits.includes(d.name)) }))
          .filter((x) => x.shared.length)
          .sort((a, b) => b.shared.length - a.shared.length);
        return [
          el("p", { className: "p6-detail-kicker" }, "What the drugs act on"),
          el("h3", { className: "p6-detail-title" }, groupFilter),
          el("h4", null, `Drugs in this group (${drugs.length})`),
          el("div", { className: "p6-chip-row" }, ...drugs.map((d) => nodeButton(d, d.info.target))),
          el("h4", null, `Cancer types with a predicted hit from this group (${cancers.length})`),
          cancers.length
            ? el("ul", { className: "p6-list" }, ...cancers.map(({ c, shared }) => el("li", null,
                nodeButton(c), el("span", { className: "p6-note" }, shared.map((d) => `${d.name} (${score(c, d.name)})`).join(", ")))))
            : el("p", { className: "p6-note" }, "No cancer type has a predicted hit from these drugs."),
          el("p", { className: "p6-note" }, "This groups drugs by the gene or process they act on. It does not look at the genes of any patient's tumour."),
        ];
      }

      function renderDetail() {
        const node = selectedId ? byId.get(selectedId) : null;
        let content;
        if (node) content = node.kind === "cancer" ? renderCancerDetail(node) : renderDrugDetail(node);
        else if (groupFilter) content = renderGroupDetail();
        else {
          content = [
            el("p", { className: "p6-detail-kicker" }, "Start here"),
            el("h3", { className: "p6-detail-title" }, "Select a dot to follow its connections"),
            el("ul", { className: "p6-help" },
              el("li", null, el("strong", null, "Round dots are cancer types. "), "A line between two of them means the computer model expects them to respond to the 25 drugs in a similar way."),
              el("li", null, el("strong", null, "Diamonds are drugs. "), "A line from a drug to a cancer type means the drug is a predicted hit there (score below −1)."),
              el("li", null, el("strong", null, "Drag "), "any dot to rearrange the map. Select one to see the details here."),
              el("li", null, el("strong", null, "Choose what the drugs act on "), "above the map to light up every drug aimed at the same gene, and the cancer types they connect.")),
          ];
        }
        detailHost.replaceChildren(...content.filter(Boolean));
      }

      const thresholdSelect = el("select", {
        id: ctx.uid("threshold"),
        onChange: (ev) => {
          threshold = Number(ev.target.value);
          rebuildLinks();
          clearGraph();
          buildGraph();
          paint();
        },
      }, ...THRESHOLDS.map((t) => el("option", { value: String(t.value), selected: t.value === threshold ? "" : null }, t.label)));
      thresholdSelect.value = String(threshold);

      const groupSelect = el("select", {
        id: ctx.uid("group"),
        onChange: (ev) => {
          groupFilter = ev.target.value;
          if (groupFilter) selectedId = null;
          paint();
          renderDetail();
        },
      }, el("option", { value: "" }, "Any gene or process"), ...model.groups.map((g) => el("option", { value: g }, g)));

      const searchInput = el("input", {
        type: "search",
        id: ctx.uid("search"),
        className: "p6-search-input",
        placeholder: "Find cancer, drug, or gene…",
        "aria-label": "Search cancer types, drugs, or gene targets on the map",
        onInput: (ev) => {
          searchQuery = ev.target.value;
          if (searchQuery.trim()) selectedId = null;
          paint();
          renderDetail();
        },
        onKeydown: (ev) => {
          if (ev.key === "Enter" && searchQuery.trim()) {
            const q = searchQuery.trim().toLowerCase();
            const first = nodes.find((n) => n.name.toLowerCase().includes(q));
            if (first) select(first.id);
          }
        },
      });

      const zoomReadoutEl = el("span", { className: "p6-zoom-readout cme-mono" }, "100%");
      const zoomBar = el("div", { className: "p6-zoom-group", role: "group", "aria-label": "Zoom connection map" },
        el("button", { type: "button", className: "p6-zoom-btn", "aria-label": "Zoom out", onClick: () => setZoom(zoom - 0.35) }, "−"),
        zoomReadoutEl,
        el("button", { type: "button", className: "p6-zoom-btn", "aria-label": "Zoom in", onClick: () => setZoom(zoom + 0.35) }, "+")
      );

      const namesToggle = el("input", {
        type: "checkbox",
        id: ctx.uid("names"),
        onChange: (ev) => { showDrugNames = ev.target.checked; paint(); },
      });

      const root = el("section", { className: "p6-module" },
        el("div", { className: "p6-controls" },
          el("label", { className: "p6-field p6-field-search", for: ctx.uid("search") }, "Find on map", searchInput),
          el("label", { className: "p6-field", for: ctx.uid("threshold") }, "Cancer link cutoff (r)", thresholdSelect),
          el("label", { className: "p6-field", for: ctx.uid("group") }, "Drug gene / pathway", groupSelect),
          el("label", { className: "p6-check", for: ctx.uid("names") }, namesToggle, "Show drug labels"),
          zoomBar,
          el("button", {
            type: "button",
            className: "p6-reset",
            onClick: () => {
              selectedId = null;
              groupFilter = "";
              searchQuery = "";
              searchInput.value = "";
              groupSelect.value = "";
              setZoom(1);
              layout(nodes, links);
              paint();
              renderDetail();
            },
          }, "Reset view")),
        el("div", { className: "p6-body" },
          el("div", { className: "p6-canvas" },
            svg,
            el("div", { className: "p6-legend" },
              el("span", null, el("i", { className: "p6-key p6-key-cancer" }), "Cancer type"),
              el("span", null, el("i", { className: "p6-key p6-key-drug" }), "Drug"),
              el("span", null, el("i", { className: "p6-key p6-key-similar" }), "Similar 25-drug profile (correlation, not causation)"),
              el("span", null, el("i", { className: "p6-key p6-key-hit" }), "Predicted hit (z < −1)")),
            statusEl),
          detailHost),
        el("p", { className: "p6-caveat" },
          el("strong", null, "Associations are not causal or clinical proof. "),
          "This map links cancer types by correlation of computer-estimated lab-dish scores across 25 drugs (not patient tumor genetics or symptoms). Only clinical studies and a care team can answer treatment questions."));

      container.replaceChildren(root);
      rebuildLinks();
      buildGraph();
      applyViewBox();
      const focus = cancerForFocus((ctx.state.get().selectedDisease || "").trim());
      if (focus) selectedId = focus.id;
      paint();
      renderDetail();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          if (!ctx.changed?.includes("selectedDisease")) return;
          const next = cancerForFocus((ctx.state.get().selectedDisease || "").trim());
          selectedId = next ? next.id : null;
          if (selectedId) {
            groupFilter = "";
            groupSelect.value = "";
          }
          paint();
          renderDetail();
        },
        unmount() {
          drag = null;
          container.replaceChildren();
        },
      };
    },
  });
})();
