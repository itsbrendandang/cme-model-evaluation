(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before registering p4-dependency-map.");
  }

  const CURATED_10_PALETTE = [
    "#0072B2",
    "#D55E00",
    "#009E73",
    "#CC79A7",
    "#E69F00",
    "#56B4E9",
    "#882255",
    "#332288",
    "#117733",
    "#999933",
  ];
  const OTHER_LINEAGE_COLOR = "#8a9992";
  const ZOOM_STEPS = [1, 1.6, 2.5, 4, 6];

  // Round-number axis ticks so the scale reads cleanly at every zoom level.
  function niceTicks(lo, hi, target = 6) {
    const span = hi - lo;
    if (!(span > 0)) return { ticks: [], step: 1 };
    const raw = span / target;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : (norm < 3 ? 2 : (norm < 7 ? 5 : 10))) * mag;
    const ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) {
      ticks.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    }
    return { ticks, step };
  }

  function buildLineagePalette(top10Lineages) {
    const map = new Map();
    const list = Array.isArray(top10Lineages) ? top10Lineages : [];
    list.forEach((lineage, idx) => {
      map.set(lineage, CURATED_10_PALETTE[idx] || OTHER_LINEAGE_COLOR);
    });
    return map;
  }

  function colorForLineage(paletteMap, lineage) {
    return paletteMap.get(lineage) || OTHER_LINEAGE_COLOR;
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(String(val));
    }
    return String(val).replace(/["\\]/g, "\\$&");
  }

  CME.registerFeature({
    id: "p4-dependency-map",
    prototype: "p4_discovery_studio",
    title: "Genes cancer cells need to survive (CRISPR screen)",
    slot: "primary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let peddepOnly = false;
      let searchQuery = "";
      let activeLineage = "__all__";
      const initialState = ctx.state?.get?.() || {};
      let lastGlobalModelId = initialState.selectedModelId || "";
      let lastSelectedDisease = initialState.selectedDisease || "";
      let pinnedModelId = lastGlobalModelId || "ACH-000424";
      let highlightDisease = Boolean(lastSelectedDisease);
      let filterDiseaseOnly = false;
      let zoomLevel = 1;
      let zoomCenter = null;

      let rootEl = null;
      let cohortHost = null;
      let coverageHost = null;
      let archivalHost = null;
      let chipsHost = null;
      let statusHost = null;
      let peekHost = null;
      let viewHost = null;
      let inspectorHost = null;
      let searchInputEl = null;

      function getDataLookups() {
        const emb = ctx.data?.embedding || { models: [], byId: new Map(), peddepIds: new Set(), top10Lineages: [] };
        const auditModels = ctx.data?.audit?.models || [];
        const auditById = new Map();
        const unmappedArchival = [];
        for (const m of auditModels) {
          auditById.set(m.id, m);
          if (!m.mapped) unmappedArchival.push(m);
        }
        const paletteMap = buildLineagePalette(emb.top10Lineages);
        return { emb, auditModels, auditById, unmappedArchival, paletteMap };
      }

      function selectModel(modelId) {
        pinnedModelId = modelId;
        lastGlobalModelId = modelId;
        ctx.state.set({ selectedModelId: modelId });
      }

      function buildHeader() {
        const { el, badge } = ctx.ui;
        cohortHost = el("div", { className: "p4-cohort-toggle", role: "group", "aria-label": "Which cell lines to show" });
        return el("header", { className: "p4-module-head" },
          el("div", { className: "p4-module-head-top" },
            el("div", { className: "p4-module-title-row" },
              badge("Lab-grown cancer cells · DepMap 26Q1", "verified"),
              el("h2", { className: "p4-module-title" }, "Which genes cancer cells need to survive (CRISPR screen)")
            ),
            cohortHost
          ),
          el("p", { className: "p4-module-sub" },
            "A CRISPR screen switches off genes one at a time to find which ones cancer cells need to survive. Each dot is one cancer model (cell line): cancer cells taken from a patient and kept growing in a lab for research. DepMap is a public database of these experiments on about 1,200 cell lines; 26Q1 is its early-2026 release. How to read this map: dots close together have more similar gene needs; each colour marks a tissue type. The map compresses many measurements into two directions (principal components), so the axes have no units. These are lab results, not patient results."
          )
        );
      }

      function buildControls() {
        const { el } = ctx.ui;
        const searchId = ctx.uid("umap-search");
        searchInputEl = el("input", {
          id: searchId,
          type: "search",
          className: "p4-search-input",
          value: searchQuery,
          placeholder: "Cell line name, DepMap ID, tissue type, or cancer…",
          "aria-label": "Find cell lines by name, DepMap ID, tissue type, or cancer. Matches are highlighted on the map.",
          onInput: (ev) => {
            searchQuery = ev.target.value;
            renderContent();
          },
        });
        statusHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Find a cancer cell line"),
            searchInputEl
          ),
          statusHost
        );

        coverageHost = el("div", {
          className: "p4-dep-coverage",
          role: "region",
          "aria-label": "Focus cancer coverage on this map",
        });
        chipsHost = el("div", { className: "p4-lineage-chips", role: "group", "aria-label": "Highlight cell lines by tissue type" });
        archivalHost = el("div", { className: "p4-archival-slot" });
        viewHost = el("div", { className: "p4-umap-view p4-umap-canvas-wrap" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Pinned cell line details", "aria-live": "polite" });

        return el("div", { className: "p4-umap-shell" },
          toolbar,
          chipsHost,
          archivalHost,
          el("div", { className: "p4-umap-workspace p4-umap-split" }, viewHost, inspectorHost)
        );
      }

      function renderCohortToggle(emb) {
        if (!cohortHost) return;
        const { el } = ctx.ui;
        const totalCount = emb.models.length;
        const peddepMappedCount = emb.models.filter((m) => m.inPeddep).length;
        const peddepTotal = emb.peddepIds?.size || 82;

        cohortHost.replaceChildren(
          el("button", {
            type: "button",
            className: "cme-btn p4-cohort-btn",
            "aria-pressed": String(!peddepOnly),
            onClick: () => {
              peddepOnly = false;
              renderContent();
            },
          }, `All ${totalCount.toLocaleString()} cell lines`),
          el("button", {
            type: "button",
            className: "cme-btn p4-cohort-btn",
            "aria-pressed": String(peddepOnly),
            onClick: () => {
              peddepOnly = true;
              renderContent();
            },
          }, `Childhood-cancer study only (PedDep 2021: ${peddepMappedCount} of ${peddepTotal})`)
        );
      }

      function renderArchivalNotice(unmappedArchival, emb) {
        if (!archivalHost) return;
        const showNotice = peddepOnly;
        if (!showNotice) {
          archivalHost.hidden = true;
          archivalHost.replaceChildren();
          return;
        }
        archivalHost.hidden = false;
        const { el, badge } = ctx.ui;
        const peddepTotal = emb.peddepIds?.size || 82;
        const peddepMapped = emb.models.filter((m) => m.inPeddep).length;

        const orderedArchival = unmappedArchival.slice().sort((a, b) => {
          const order = { TTC642: 0, R262: 1, RH18DM: 2 };
          const oa = Object.hasOwn(order, a.name) ? order[a.name] : 9;
          const ob = Object.hasOwn(order, b.name) ? order[b.name] : 9;
          return oa - ob || a.name.localeCompare(b.name);
        });

        const notice = el("div", {
          className: "p4-archival-notice",
          dataset: { p4PeddepNotice: "true" },
          role: "region",
          "aria-label": "PedDep 2021 models that are not on this map",
        },
        el("div", { className: "p4-archival-head" },
          badge(`${orderedArchival.length} not on this map`, "warning"),
          el("strong", null,
            `${peddepMapped} of the ${peddepTotal} PedDep 2021 models have DepMap 26Q1 data and appear as dots. These ${orderedArchival.length} older (20Q1) models do not, so they have no dot. Click one to see what is recorded:`
          )
        ),
        el("div", { className: "p4-archival-list" },
          ...orderedArchival.map((m) =>
            el("button", {
              type: "button",
              className: "p4-archival-chip",
              "aria-pressed": String(pinnedModelId === m.id),
              onClick: () => selectModel(m.id),
            },
            el("strong", null, m.name),
            ` (${m.id}, ${m.disease}, ${m.annotationRelease || "20Q1"})`)
          )
        ));

        archivalHost.replaceChildren(notice);
      }

      function renderCoverageStrip(selectedDisease, focusDisease, emb, embHits, archivalHits) {
        if (!coverageHost) return;
        const { el } = ctx.ui;
        const peddepHits = embHits.filter((m) => m.inPeddep).length;
        const catalogHits = embHits.filter((m) => m.inCatalog).length;
        const archivalNames = archivalHits.map((m) => m.name).join(", ");

        let readoutTail;
        if (embHits.length > 0) {
          const archivalSuffix = archivalHits.length
            ? ` · plus ${archivalHits.length} older (20Q1) line${archivalHits.length === 1 ? "" : "s"} not on the map: ${archivalNames}`
            : "";
          readoutTail = ` · ${embHits.length} cell line${embHits.length === 1 ? "" : "s"} on this map · ${peddepHits} in PedDep 2021 · ${catalogHits} in the verified catalog${archivalSuffix}`;
        } else {
          const archivalPart = archivalHits.length
            ? ` ${archivalHits.length} older (20Q1) line${archivalHits.length === 1 ? "" : "s"} exist${archivalHits.length === 1 ? "s" : ""} but ${archivalHits.length === 1 ? "is" : "are"} not on the map: ${archivalNames}.`
            : "";
          const mapScope = peddepOnly
            ? `the ${emb.models.filter((m) => m.inPeddep).length.toLocaleString()} PedDep 2021 cell lines`
            : `all ${emb.models.length.toLocaleString()} cell lines`;
          readoutTail = ` · No cell line on this map carries this disease label, so nothing is highlighted. That is a gap in coverage, not a finding.${archivalPart} Showing ${mapScope}.`;
        }

        const summaryNode = el("p", { className: "p4-dep-coverage-text" },
        selectedDisease ? "Focus cancer: " : "Default focus: ",
        el("strong", null, focusDisease),
        readoutTail);

        const actionNodes = [];
        if (embHits.length > 0) {
          const hlId = ctx.uid("umap-hl-disease");
          const fltId = ctx.uid("umap-flt-disease");
          actionNodes.push(
            el("label", { className: "p4-toggle-label", htmlFor: hlId },
              el("input", {
                id: hlId,
                type: "checkbox",
                checked: highlightDisease,
                "aria-label": `Highlight ${focusDisease} cell lines on the map`,
                onChange: (ev) => {
                  highlightDisease = Boolean(ev.target.checked);
                  renderContent();
                },
              }),
              `Highlight ${focusDisease}`
            ),
            el("label", { className: "p4-toggle-label", htmlFor: fltId },
              el("input", {
                id: fltId,
                type: "checkbox",
                checked: filterDiseaseOnly,
                "aria-label": `Show only ${focusDisease} cell lines on the map`,
                onChange: (ev) => {
                  filterDiseaseOnly = Boolean(ev.target.checked);
                  renderContent();
                },
              }),
              `Show only ${focusDisease}`
            )
          );
        }

        if (selectedDisease) {
          actionNodes.push(
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => {
                filterDiseaseOnly = false;
                highlightDisease = false;
                ctx.state.set({ selectedDisease: "" });
              },
            }, "Clear focus")
          );
        }

        if (actionNodes.length) {
          coverageHost.replaceChildren(
            summaryNode,
            el("div", { className: "p4-dep-coverage-actions" }, ...actionNodes)
          );
        } else {
          coverageHost.replaceChildren(summaryNode);
        }
      }

      function renderLineageChips(cohortModels, emb, paletteMap) {
        if (!chipsHost) return;
        const { el } = ctx.ui;
        const top10 = emb.top10Lineages || [];
        const top10Set = new Set(top10);

        const counts = new Map();
        let otherCount = 0;
        for (const m of cohortModels) {
          if (top10Set.has(m.lineage)) {
            counts.set(m.lineage, (counts.get(m.lineage) || 0) + 1);
          } else {
            otherCount++;
          }
        }

        const chips = [
          el("span", { className: "p4-chips-label" }, "Each dot is one cancer cell line. Colour shows tissue type. Choose a colour to highlight:"),
          el("button", {
            type: "button",
            className: "p4-lineage-chip",
            dataset: { lineage: "__all__", color: "" },
            "aria-pressed": String(activeLineage === "__all__"),
            onClick: () => {
              activeLineage = "__all__";
              renderContent();
            },
          }, `All tissue types (${cohortModels.length.toLocaleString()})`),
          ...top10.map((lineage, idx) => {
            const color = CURATED_10_PALETTE[idx] || OTHER_LINEAGE_COLOR;
            const count = counts.get(lineage) || 0;
            return el("button", {
              type: "button",
              className: "p4-lineage-chip",
              dataset: { lineage, color },
              "aria-pressed": String(activeLineage === lineage),
              onClick: () => {
                activeLineage = activeLineage === lineage ? "__all__" : lineage;
                renderContent();
              },
            },
            el("span", {
              className: "p4-chip-swatch",
              style: { backgroundColor: color },
              "aria-hidden": "true",
            }),
            `${lineage} (${count})`);
          }),
          el("button", {
            type: "button",
            className: "p4-lineage-chip",
            dataset: { lineage: "__other__", color: OTHER_LINEAGE_COLOR },
            "aria-pressed": String(activeLineage === "__other__"),
            onClick: () => {
              activeLineage = activeLineage === "__other__" ? "__all__" : "__other__";
              renderContent();
            },
          },
          el("span", {
            className: "p4-chip-swatch",
            style: { backgroundColor: OTHER_LINEAGE_COLOR },
            "aria-hidden": "true",
          }),
          `Other tissue types (${otherCount})`),
        ];

        chipsHost.replaceChildren(...chips);
      }

      function renderInspector(activeId, lookups, selectedDisease) {
        if (!inspectorHost) return;
        const { el, badge, link, formatNum } = ctx.ui;
        const { emb, auditById, paletteMap } = lookups;

        const embModel = emb.byId?.get(activeId) || null;
        const auditModel = auditById.get(activeId) || null;
        const st = ctx.state?.get?.() || {};
        const shortlist = Array.isArray(st.shortlist) ? st.shortlist : [];
        const inShortlist = activeId ? shortlist.includes(activeId) : false;

        if (!embModel && !auditModel) {
          inspectorHost.replaceChildren(
            el("div", { className: "p4-inspector-empty" },
              el("h3", { className: "p4-inspector-title" }, "Cancer cell line details"),
              el("p", null, "Select a dot (or use Tab and press Enter) to keep a cancer cell line selected and see its tissue type, cancer name, data source, and catalog listing.")
            )
          );
          return;
        }

        const name = embModel?.cellLine || auditModel?.name || activeId;
        const lineage = embModel?.lineage || auditModel?.lineage || "Not recorded";
        const disease = embModel?.disease || auditModel?.disease || "Not documented";
        const color = colorForLineage(paletteMap, lineage);
        const isPeddep = Boolean(embModel?.inPeddep || auditModel);
        const isMapped26Q1 = Boolean(embModel);
        const isCatalog = Boolean(embModel?.inCatalog);
        const isUnmappedArchival = Boolean(auditModel && !auditModel.mapped);
        const isDiseaseMatch = Boolean(selectedDisease && ctx.data.matchDisease(disease, selectedDisease));

        const badgeRow = [
          isMapped26Q1 ? badge("Measured in lab-grown cells · DepMap 26Q1", "verified") : null,
          isPeddep ? badge("PedDep 2021", "info") : null,
          isCatalog ? badge("Listed in checked catalog", "verified") : null,
          isUnmappedArchival ? badge(`Older ${auditModel.annotationRelease || "20Q1"} record · not on the map`, "warning") : null,
          auditModel?.availability === "listed" ? badge(`Repository: ${auditModel.repository || "Listed"}`, "verified") : null,
          isDiseaseMatch ? badge("Matches cancer focus", "info") : null,
        ].filter(Boolean);

        const provenanceText = isUnmappedArchival
          ? `PedDep 2021 (older ${auditModel.annotationRelease || "20Q1"} record)`
          : (isPeddep ? "DepMap 26Q1 and PedDep 2021" : "DepMap 26Q1");

        const repoNode = auditModel?.repositoryUrl
          ? link(`${auditModel.repository || "View listing"} ↗`, auditModel.repositoryUrl)
          : (auditModel?.repository
              ? auditModel.repository
              : (isCatalog ? "Checked catalog" : "Not recorded"));

        const coordText = embModel
          ? `Direction 1 ${formatNum(embModel.x, 2)} · Direction 2 ${formatNum(embModel.y, 2)}`
          : "Not on the map (no 26Q1 data)";

        inspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, "Pinned cell line"),
              el("h3", { className: "p4-inspector-title" }, name),
              el("div", { className: "p4-inspector-meta" }, el("code", null, activeId))
            ),
            el("div", { className: "p4-inspector-meta" }, ...badgeRow)
          ),
          el("div", { className: "p4-kv-grid p4-kv-list" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Tissue type"),
              el("strong", null,
                el("span", {
                  className: "p4-chip-swatch",
                  style: { backgroundColor: color },
                  "aria-hidden": "true",
                }),
                lineage
              )
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Disease"),
              el("strong", null, disease)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Map position (two compressed directions)"),
              el("strong", null, coordText)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Data source"),
              el("strong", null, provenanceText)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Repository"),
              el("strong", null, repoNode)
            )
          ),
          el("div", { className: "p4-inspector-actions" },
            el("button", {
              type: "button",
              className: `cme-btn ${inShortlist ? "cme-btn-primary" : "cme-btn-secondary"}`,
              "aria-pressed": String(inShortlist),
              onClick: () => ctx.state.toggleShortlist(activeId),
            }, inShortlist ? "In shortlist ✓" : "Add to shortlist"),
            disease && disease !== "Not documented" ? el("button", {
              type: "button",
              className: `cme-btn ${isDiseaseMatch ? "cme-btn-primary" : "cme-btn-secondary"}`,
              "aria-pressed": String(isDiseaseMatch),
              onClick: () => ctx.state.set({ selectedDisease: isDiseaseMatch ? "" : disease }),
            }, isDiseaseMatch ? `Page focused on ${disease} ✓` : `Focus page on ${disease}`) : null
          )
        );
      }

      function renderScatterPlot(displayModels, isHighlightedFn, isDiseaseHitFn, activeId, lookups, highlightedDiseaseName) {
        viewHost.className = "p4-umap-view p4-umap-canvas-wrap";
        const { el, svgEl, formatNum } = ctx.ui;
        const { emb, paletteMap } = lookups;

        const focusedCircleId = (typeof document !== "undefined" && viewHost.contains(document.activeElement))
          ? document.activeElement?.getAttribute?.("data-model-id") || null
          : null;
        const focusedZoomAction = (typeof document !== "undefined" && viewHost.contains(document.activeElement))
          ? document.activeElement?.dataset?.zoomAction || null
          : null;

        if (!displayModels.length) {
          peekHost = null;
          viewHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, "No cell lines on the map match the current filters."),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  activeLineage = "__all__";
                  filterDiseaseOnly = false;
                  zoomLevel = 1;
                  zoomCenter = null;
                  if (searchInputEl) searchInputEl.value = "";
                  renderContent();
                },
              }, "Reset filters")
            )
          );
          return;
        }

        const width = 760;
        const height = 520;
        const padL = 56;
        const padR = 16;
        const padT = 14;
        const padB = 48;
        const plotW = width - padL - padR;
        const plotH = height - padT - padB;

        const allModels = emb.models || [];
        let rawMinX = Infinity;
        let rawMaxX = -Infinity;
        let rawMinY = Infinity;
        let rawMaxY = -Infinity;
        for (const m of allModels) {
          if (m.x < rawMinX) rawMinX = m.x;
          if (m.x > rawMaxX) rawMaxX = m.x;
          if (m.y < rawMinY) rawMinY = m.y;
          if (m.y > rawMaxY) rawMaxY = m.y;
        }
        if (!Number.isFinite(rawMinX)) {
          rawMinX = -10;
          rawMaxX = 10;
          rawMinY = -10;
          rawMaxY = 10;
        }
        const rawSpanX = (rawMaxX - rawMinX) || 1;
        const rawSpanY = (rawMaxY - rawMinY) || 1;
        const fullMinX = rawMinX - rawSpanX * 0.04;
        const fullMaxX = rawMaxX + rawSpanX * 0.04;
        const fullMinY = rawMinY - rawSpanY * 0.04;
        const fullMaxY = rawMaxY + rawSpanY * 0.04;
        const fullSpanX = fullMaxX - fullMinX;
        const fullSpanY = fullMaxY - fullMinY;

        const activeEmbModel = emb.byId?.get(activeId) || null;
        const defaultCenter = activeEmbModel
          ? { x: activeEmbModel.x, y: activeEmbModel.y }
          : { x: (fullMinX + fullMaxX) / 2, y: (fullMinY + fullMaxY) / 2 };

        const visSpanX = fullSpanX / zoomLevel;
        const visSpanY = fullSpanY / zoomLevel;
        const clampCenter = (cxVal, cyVal, spanX, spanY) => ({
          x: Math.max(fullMinX + spanX / 2, Math.min(fullMaxX - spanX / 2, cxVal)),
          y: Math.max(fullMinY + spanY / 2, Math.min(fullMaxY - spanY / 2, cyVal)),
        });

        let minX = fullMinX;
        let maxX = fullMaxX;
        let minY = fullMinY;
        let maxY = fullMaxY;
        let activeCenter = clampCenter(defaultCenter.x, defaultCenter.y, visSpanX, visSpanY);
        if (zoomLevel > 1) {
          const baseC = zoomCenter || defaultCenter;
          activeCenter = clampCenter(baseC.x, baseC.y, visSpanX, visSpanY);
          minX = activeCenter.x - visSpanX / 2;
          maxX = activeCenter.x + visSpanX / 2;
          minY = activeCenter.y - visSpanY / 2;
          maxY = activeCenter.y + visSpanY / 2;
        }

        const sx = (v) => padL + ((v - minX) / (maxX - minX)) * plotW;
        const sy = (v) => (height - padB) - ((v - minY) / (maxY - minY)) * plotH;

        peekHost = el("span", { className: "p4-umap-peek" },
          zoomLevel > 1
            ? "Drag to move the map · point to a dot for details · select to keep it selected"
            : "Point to a dot for details · select to keep it selected · double-click to zoom"
        );

        const zoomIdx = Math.max(0, ZOOM_STEPS.indexOf(zoomLevel));
        const setZoomAt = (nextZoom, centerCandidate) => {
          zoomLevel = nextZoom;
          if (zoomLevel <= 1) {
            zoomLevel = 1;
            zoomCenter = null;
          } else {
            const nextSpanX = fullSpanX / zoomLevel;
            const nextSpanY = fullSpanY / zoomLevel;
            const base = centerCandidate || zoomCenter || defaultCenter;
            zoomCenter = clampCenter(base.x, base.y, nextSpanX, nextSpanY);
          }
          renderContent();
        };
        const panBy = (dxFrac, dyFrac) => {
          if (zoomLevel <= 1) return;
          const base = zoomCenter || activeCenter;
          zoomCenter = clampCenter(base.x + dxFrac * visSpanX, base.y + dyFrac * visSpanY, visSpanX, visSpanY);
          renderContent();
        };

        // Keep the data point under the cursor fixed while the zoom level changes.
        const zoomAround = (nextZoom, point) => {
          if (nextZoom === zoomLevel) return;
          if (!point || nextZoom <= 1) return setZoomAt(nextZoom, null);
          const nextSpanX = fullSpanX / nextZoom;
          const nextSpanY = fullSpanY / nextZoom;
          const fx = (point.x - minX) / (maxX - minX);
          const fy = (point.y - minY) / (maxY - minY);
          setZoomAt(nextZoom, {
            x: point.x - fx * nextSpanX + nextSpanX / 2,
            y: point.y - fy * nextSpanY + nextSpanY / 2,
          });
        };

        const zoomControls = el("div", { className: "p4-umap-zoom-controls", role: "group", "aria-label": "Map zoom and pan" },
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "out" },
            "aria-label": "Zoom out",
            title: "Zoom out",
            disabled: zoomLevel <= 1,
            onClick: () => setZoomAt(ZOOM_STEPS[Math.max(0, zoomIdx - 1)]),
          }, "−"),
          el("span", { className: "p4-zoom-readout", "aria-live": "polite", "aria-label": `Zoom ${Math.round(zoomLevel * 100)} percent` }, `${Math.round(zoomLevel * 100)}%`),
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "in" },
            "aria-label": "Zoom in",
            title: "Zoom in",
            disabled: zoomIdx >= ZOOM_STEPS.length - 1,
            onClick: () => setZoomAt(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIdx + 1)]),
          }, "+"),
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "pinned" },
            "aria-label": activeEmbModel ? `Zoom in on the pinned cell line, ${activeEmbModel.cellLine}` : "Zoom in on the pinned cell line",
            title: activeEmbModel ? `Centre the map on ${activeEmbModel.cellLine}` : "The pinned cell line is not on the map",
            disabled: !activeEmbModel,
            onClick: () => {
              if (activeEmbModel) setZoomAt(2.5, { x: activeEmbModel.x, y: activeEmbModel.y });
            },
          }, "Zoom to selected dot"),
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "reset" },
            "aria-label": "Reset zoom to show the whole map",
            title: "Show the whole map",
            disabled: zoomLevel <= 1,
            onClick: () => setZoomAt(1, null),
          }, "Reset"),
          zoomLevel > 1 ? el("span", { className: "p4-umap-pan-group", role: "group", "aria-label": "Move the map" },
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "left" },
              "aria-label": "Move map left",
              onClick: () => panBy(-0.25, 0),
            }, "←"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "up" },
              "aria-label": "Move map up",
              onClick: () => panBy(0, 0.25),
            }, "↑"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "down" },
              "aria-label": "Move map down",
              onClick: () => panBy(0, -0.25),
            }, "↓"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "right" },
              "aria-label": "Move map right",
              onClick: () => panBy(0.25, 0),
            }, "→")
          ) : null
        );

        const plotBar = el("div", { className: "p4-umap-plotbar" }, peekHost, zoomControls);

        const clipId = ctx.uid("umap-clip");
        const svgChildren = [
          svgEl("defs", null,
            svgEl("clipPath", { id: clipId },
              svgEl("rect", {
                x: String(padL),
                y: String(padT),
                width: String(plotW),
                height: String(plotH),
                rx: "6",
              })
            )
          ),
        ];

        // Background frame
        svgChildren.push(svgEl("rect", {
          x: String(padL),
          y: String(padT),
          width: String(plotW),
          height: String(plotH),
          fill: "#FFFFFF",
          stroke: "#E5E7EB",
          "stroke-width": "1",
          rx: "6",
        }));

        // Round-number gridlines and tick labels; the zero lines are drawn slightly stronger.
        const xAxis = niceTicks(minX, maxX, 7);
        const yAxis = niceTicks(minY, maxY, 5);
        const tickText = (v, step) => formatNum(v, step < 1 ? 1 : 0);
        for (const vx of xAxis.ticks) {
          const px = sx(vx).toFixed(1);
          svgChildren.push(
            svgEl("line", {
              x1: px, y1: String(padT), x2: px, y2: String(height - padB),
              stroke: vx === 0 ? "#CBD5E1" : "#F1F3F5", "stroke-width": "1",
              "stroke-dasharray": vx === 0 ? "4 4" : null,
            }),
            svgEl("text", {
              x: px,
              y: String(height - padB + 17),
              "text-anchor": "middle",
              fill: "#4B5563",
              "font-size": "12",
            }, tickText(vx, xAxis.step))
          );
        }
        for (const vy of yAxis.ticks) {
          const py = sy(vy).toFixed(1);
          svgChildren.push(
            svgEl("line", {
              x1: String(padL), y1: py, x2: String(width - padR), y2: py,
              stroke: vy === 0 ? "#CBD5E1" : "#F1F3F5", "stroke-width": "1",
              "stroke-dasharray": vy === 0 ? "4 4" : null,
            }),
            svgEl("text", {
              x: String(padL - 8),
              y: String(Number(py) + 4),
              "text-anchor": "end",
              fill: "#4B5563",
              "font-size": "12",
            }, tickText(vy, yAxis.step))
          );
        }

        svgChildren.push(
          svgEl("text", {
            x: String((padL + width - padR) / 2),
            y: String(height - 9),
            "text-anchor": "middle",
            fill: "#111827",
            "font-size": "13",
            "font-weight": "600",
          }, "Direction 1 (principal component; no units)"),
          svgEl("text", {
            x: "15",
            y: String((padT + height - padB) / 2),
            "text-anchor": "middle",
            fill: "#111827",
            "font-size": "13",
            "font-weight": "600",
            transform: `rotate(-90 15 ${(padT + height - padB) / 2})`,
          }, "Direction 2 (principal component; no units)")
        );

        // Paint order: dimmed non-catalog -> matched non-catalog -> selected non-catalog -> dimmed catalog -> matched catalog -> blue focus halo
        const dimmedRegular = [];
        const matchedRegular = [];
        const selectedRegular = [];
        const dimmedCatalog = [];
        const matchedCatalog = [];
        let haloTarget = null;

        for (const m of displayModels) {
          const isMatched = isHighlightedFn(m);
          const isSelected = m.id === activeId;
          if (isSelected) haloTarget = m;

          if (m.inCatalog) {
            if (isMatched || isSelected) matchedCatalog.push(m);
            else dimmedCatalog.push(m);
          } else if (isSelected) {
            selectedRegular.push(m);
          } else if (isMatched) {
            matchedRegular.push(m);
          } else {
            dimmedRegular.push(m);
          }
        }

        const orderedPoints = [
          ...dimmedRegular,
          ...matchedRegular,
          ...selectedRegular,
          ...dimmedCatalog,
          ...matchedCatalog,
        ];

        const zoomScale = Math.min(1.6, 1 + (zoomLevel - 1) * 0.2);
        const isCompactSubset = displayModels.length <= 160;
        const pointNodes = [];

        // Floating tooltip positioned in viewBox percentages, so no layout measurement is needed.
        const tipHost = el("div", { className: "p4-umap-tip", role: "tooltip", hidden: true });
        const hideTip = () => {
          tipHost.hidden = true;
        };
        const showTipForModel = (m, cxNum, cyNum) => {
          const flags = [
            m.id === activeId ? "Pinned" : null,
            m.inCatalog ? "In verified catalog" : null,
            m.inPeddep ? "PedDep 2021" : null,
          ].filter(Boolean).join(" · ");
          tipHost.replaceChildren(...[
            el("strong", null, m.cellLine),
            el("span", null, m.disease),
            el("span", { className: "p4-umap-tip-meta" }, `Tissue type: ${m.lineage} · Cell line ID: ${m.id}`),
            flags ? el("span", { className: "p4-umap-tip-meta" }, flags) : null,
          ].filter(Boolean));
          const fx = cxNum / width;
          tipHost.className = [
            "p4-umap-tip",
            cyNum < 150 ? "is-below" : "",
            fx < 0.22 ? "is-start" : (fx > 0.78 ? "is-end" : ""),
          ].filter(Boolean).join(" ");
          tipHost.style.left = `${(fx * 100).toFixed(2)}%`;
          tipHost.style.top = `${((cyNum / height) * 100).toFixed(2)}%`;
          tipHost.hidden = false;
        };

        for (const m of orderedPoints) {
          const isMatched = isHighlightedFn(m);
          const isDiseaseHit = isDiseaseHitFn(m);
          const isSelected = m.id === activeId;
          const color = colorForLineage(paletteMap, m.lineage);
          const cx = sx(m.x).toFixed(1);
          const cy = sy(m.y).toFixed(1);

          let baseR;
          if (isSelected) baseR = 9.6;
          else if (m.inCatalog) baseR = 8.8;
          else if (isMatched) baseR = (isCompactSubset || isDiseaseHit) ? 7.2 : 5.8;
          else baseR = 4.6;
          const r = (baseR * zoomScale).toFixed(1);

          const opacity = isSelected ? "1" : (isMatched ? "0.92" : (m.inCatalog ? "0.70" : "0.20"));
          const classes = [
            "p4-umap-dot",
            m.inCatalog ? "is-catalog" : "",
            isSelected ? "is-selected" : "",
            isDiseaseHit ? "is-disease-hit" : "",
            !isMatched && !isSelected ? "is-dimmed" : "",
          ].filter(Boolean).join(" ");

          const aria = [
            `${m.cellLine} (${m.id})`,
            m.lineage,
            m.disease,
            m.inCatalog ? "in verified catalog" : null,
            m.inPeddep ? "PedDep 2021" : null,
            isSelected ? "pinned" : null,
          ].filter(Boolean).join(", ");
          const cxNum = Number(cx);
          const cyNum = Number(cy);

          pointNodes.push(svgEl("circle", {
            cx,
            cy,
            r,
            fill: color,
            "fill-opacity": opacity,
            stroke: m.inCatalog ? "#192e2b" : ((isSelected || isDiseaseHit) ? "#0066CC" : "#ffffff"),
            "stroke-width": m.inCatalog ? "2.6" : ((isSelected || isDiseaseHit) ? "1.9" : "1.0"),
            "stroke-opacity": isMatched || m.inCatalog || isSelected ? "1" : "0.3",
            className: classes,
            tabindex: "0",
            role: "button",
            "aria-label": aria,
            "aria-pressed": String(isSelected),
            "data-model-id": m.id,
            "data-in-catalog": String(Boolean(m.inCatalog)),
            "data-lineage": m.lineage,
            "data-color": color,
            onMouseEnter: () => showTipForModel(m, cxNum, cyNum),
            onMouseLeave: hideTip,
            onFocus: () => showTipForModel(m, cxNum, cyNum),
            onBlur: hideTip,
            onClick: () => selectModel(m.id),
            onKeyDown: (ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                selectModel(m.id);
              }
            },
          }));
        }

        if (haloTarget) {
          pointNodes.push(svgEl("circle", {
            className: "p4-focus-halo",
            cx: sx(haloTarget.x).toFixed(1),
            cy: sy(haloTarget.y).toFixed(1),
            r: (14.5 * zoomScale).toFixed(1),
            fill: "none",
            stroke: "#0066CC",
            "stroke-width": "2.5",
            "pointer-events": "none",
          }));
        }

        const panGroup = svgEl("g", { className: "p4-umap-points" }, ...pointNodes);
        svgChildren.push(svgEl("g", { "clip-path": `url(#${clipId})` }, panGroup));

        // Convert a pointer position to data coordinates (the SVG scales uniformly with its width).
        const pointerToData = (ev) => {
          const rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
          if (!rect || !rect.width) return null;
          const k = rect.width / width;
          const vx = (ev.clientX - rect.left) / k;
          const vy = (ev.clientY - rect.top) / k;
          if (vx < padL || vx > width - padR || vy < padT || vy > height - padB) return null;
          return {
            x: minX + ((vx - padL) / plotW) * (maxX - minX),
            y: minY + (((height - padB) - vy) / plotH) * (maxY - minY),
          };
        };
        const dragCenter = (state, ev) => {
          const rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
          const pxW = rect && rect.width ? (rect.width * (plotW / width)) : plotW;
          const pxH = rect && rect.height ? (rect.height * (plotH / height)) : plotH;
          return clampCenter(
            state.cx - ((ev.clientX - state.x) / pxW) * visSpanX,
            state.cy + ((ev.clientY - state.y) / pxH) * visSpanY,
            visSpanX,
            visSpanY
          );
        };
        let lastWheelAt = 0;

        let dragState = null;
        const svg = svgEl("svg", {
          className: `p4-umap-svg${zoomLevel > 1 ? " is-zoomed" : ""}`,
          viewBox: `0 0 ${width} ${height}`,
          role: "group",
          "aria-label": "Map of DepMap 26Q1 gene-switch-off results for cancer cell lines. Use Tab to move through the dots and press Enter or Space to select one.",
          onDblClick: (ev) => {
            if (zoomIdx >= ZOOM_STEPS.length - 1) return;
            ev.preventDefault?.();
            zoomAround(ZOOM_STEPS[zoomIdx + 1], pointerToData(ev));
          },
          onWheel: (ev) => {
            // Pinch gestures arrive as ctrl+wheel; plain scrolling is left alone so the page still scrolls.
            if (!ev.ctrlKey && !ev.metaKey) return;
            ev.preventDefault?.();
            const now = Date.now();
            if (now - lastWheelAt < 220) return;
            const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, zoomIdx + (ev.deltaY < 0 ? 1 : -1)));
            if (nextIdx === zoomIdx) return;
            lastWheelAt = now;
            zoomAround(ZOOM_STEPS[nextIdx], pointerToData(ev));
          },
          onPointerDown: (ev) => {
            if (zoomLevel <= 1 || ev.button !== 0) return;
            dragState = {
              x: ev.clientX,
              y: ev.clientY,
              cx: activeCenter.x,
              cy: activeCenter.y,
              moved: false,
            };
          },
          onPointerMove: (ev) => {
            if (!dragState) return;
            const dx = ev.clientX - dragState.x;
            const dy = ev.clientY - dragState.y;
            if (!dragState.moved && (dx * dx + dy * dy) > 16) {
              dragState.moved = true;
              hideTip();
              svg.setPointerCapture?.(ev.pointerId);
              svg.classList?.add("is-dragging");
            }
            if (dragState.moved) {
              // Slide the dots with the pointer; axes are redrawn when the drag ends.
              const c = dragCenter(dragState, ev);
              const tx = -((c.x - dragState.cx) / visSpanX) * plotW;
              const ty = ((c.y - dragState.cy) / visSpanY) * plotH;
              panGroup.setAttribute("transform", `translate(${tx.toFixed(1)} ${ty.toFixed(1)})`);
            }
          },
          onPointerUp: (ev) => {
            if (!dragState) return;
            const state = dragState;
            dragState = null;
            if (!state.moved) return;
            zoomCenter = dragCenter(state, ev);
            renderContent();
          },
          onPointerCancel: () => {
            if (!dragState) return;
            const wasMoved = dragState.moved;
            dragState = null;
            if (wasMoved) renderContent();
          },
        }, ...svgChildren);

        const legendNote = el("div", { className: "p4-svg-legend" },
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-lineage", "aria-hidden": "true" }),
            "Dot colour: tissue type (see choices above)"
          ),
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-catalog", "aria-hidden": "true" }),
            "Dark ring: listed in the checked catalog"
          ),
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-selected", "aria-hidden": "true" }),
            "Blue halo: selected cancer cell line"
          ),
          highlightedDiseaseName ? el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-disease", "aria-hidden": "true" }),
            `Blue outline: cancer type ${highlightedDiseaseName}`
          ) : null
        );

        viewHost.replaceChildren(plotBar, el("div", { className: "p4-umap-stage" }, svg, tipHost), legendNote);

        if (focusedCircleId) {
          const target = viewHost.querySelector(`circle[data-model-id="${escapeAttr(focusedCircleId)}"]`);
          target?.focus?.({ preventScroll: true });
        } else if (focusedZoomAction) {
          const btn = viewHost.querySelector(`button.p4-zoom-btn[data-zoom-action="${escapeAttr(focusedZoomAction)}"]`);
          if (btn && !btn.disabled) btn.focus?.({ preventScroll: true });
        }
      }

      function renderContent() {
        const lookups = getDataLookups();
        const { emb, auditById, unmappedArchival, paletteMap } = lookups;
        const st = ctx.state?.get?.() || {};
        const selectedDisease = st.selectedDisease || "";
        const focusDisease = typeof ctx.data?.resolveFocusDisease === "function"
          ? ctx.data.resolveFocusDisease(selectedDisease)
          : (selectedDisease || "Ewing Sarcoma");

        const embHits = emb.models.filter((m) => ctx.data.matchDisease(m.disease, focusDisease));
        const archivalHits = unmappedArchival.filter((m) => ctx.data.matchDisease(m.disease, focusDisease));
        const diseaseAvailable = embHits.length > 0;
        const diseaseHighlightActive = diseaseAvailable && highlightDisease;
        const diseaseFilterActive = diseaseAvailable && filterDiseaseOnly;

        renderCohortToggle(emb);
        renderCoverageStrip(selectedDisease, focusDisease, emb, embHits, archivalHits);
        renderArchivalNotice(unmappedArchival, emb);

        const cohortModels = peddepOnly
          ? emb.models.filter((m) => m.inPeddep)
          : emb.models;

        const top10Set = new Set(emb.top10Lineages || []);
        const q = searchQuery.trim().toLowerCase();

        renderLineageChips(cohortModels, emb, paletteMap);

        const isDiseaseHitFn = (m) => Boolean(diseaseHighlightActive && ctx.data.matchDisease(m.disease, focusDisease));

        const matchesLocalFilters = (m) => {
          if (activeLineage === "__other__" && top10Set.has(m.lineage)) return false;
          if (activeLineage !== "__all__" && activeLineage !== "__other__" && m.lineage !== activeLineage) return false;
          if (diseaseFilterActive && !ctx.data.matchDisease(m.disease, focusDisease)) return false;
          if (q) {
            const hay = `${m.cellLine} ${m.id} ${m.lineage} ${m.disease}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        };

        const displayModels = diseaseFilterActive
          ? cohortModels.filter((m) => ctx.data.matchDisease(m.disease, focusDisease))
          : cohortModels;

        const matchingModels = cohortModels.filter(matchesLocalFilters);
        const hasActiveHighlight = Boolean(q || activeLineage !== "__all__" || diseaseHighlightActive || diseaseFilterActive);
        const isHighlightedFn = (m) => {
          if (!matchesLocalFilters(m)) return false;
          if (diseaseHighlightActive && !diseaseFilterActive && !q && activeLineage === "__all__") {
            return ctx.data.matchDisease(m.disease, focusDisease);
          }
          return true;
        };

        const activeId = (pinnedModelId && (emb.byId?.has(pinnedModelId) || auditById.has(pinnedModelId)))
          ? pinnedModelId
          : (st.selectedModelId && (emb.byId?.has(st.selectedModelId) || auditById.has(st.selectedModelId))
              ? st.selectedModelId
              : (matchingModels[0]?.id || cohortModels[0]?.id || ""));

        if (statusHost) {
          const highlightedModels = cohortModels.filter(isHighlightedFn);
          const catalogCount = highlightedModels.filter((m) => m.inCatalog).length;
          statusHost.textContent = hasActiveHighlight
            ? `${highlightedModels.length.toLocaleString()} of ${cohortModels.length.toLocaleString()} cell lines highlighted · ${catalogCount} in checked catalog`
            : `${cohortModels.length.toLocaleString()} cell lines shown · ${catalogCount} in checked catalog`;
        }

        renderScatterPlot(displayModels, isHighlightedFn, isDiseaseHitFn, activeId, lookups,
          diseaseHighlightActive ? focusDisease : "");

        renderInspector(activeId, lookups, selectedDisease);
      }

      const controlsShell = buildControls();
      rootEl = ctx.ui.el("div", { className: "p4-module p4-umap-module" },
        buildHeader(),
        coverageHost,
        controlsShell
      );
      container.replaceChildren(rootEl);
      renderContent();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          const st = ctx.state?.get?.() || {};
          if (st.selectedModelId && st.selectedModelId !== lastGlobalModelId) {
            lastGlobalModelId = st.selectedModelId;
            pinnedModelId = st.selectedModelId;
          }
          const nextDisease = st.selectedDisease || "";
          if (nextDisease !== lastSelectedDisease) {
            lastSelectedDisease = nextDisease;
            highlightDisease = Boolean(nextDisease);
            if (!nextDisease) filterDiseaseOnly = false;
          }
          renderContent();
        },
        unmount() {
          zoomLevel = 1;
          zoomCenter = null;
          rootEl = null;
          cohortHost = null;
          coverageHost = null;
          archivalHost = null;
          chipsHost = null;
          statusHost = null;
          peekHost = null;
          viewHost = null;
          inspectorHost = null;
          searchInputEl = null;
          container.replaceChildren();
        },
      };
    },
  });
})();
