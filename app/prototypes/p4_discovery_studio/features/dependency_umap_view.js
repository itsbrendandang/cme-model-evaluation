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
  const PAGE_SIZE = 25;
  const ZOOM_STEPS = [1, 1.6, 2.5, 4];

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
    title: "CRISPR Dependency Projection",
    slot: "primary",
    category: "Dependencies",
    variants: [
      { id: "curated-10", label: "Top-10 Curated Palette" },
      { id: "peddep-spotlight", label: "PedDep 2021 Spotlight (79/82)" },
      { id: "accessible-table", label: "Keyboard Data Table" },
    ],
    defaultVariant: "curated-10",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let peddepOnly = ctx.variant === "peddep-spotlight";
      let searchQuery = "";
      let activeLineage = "__all__";
      const initialState = ctx.state?.get?.() || {};
      let lastGlobalModelId = initialState.selectedModelId || "";
      let lastSelectedDisease = initialState.selectedDisease || "";
      let pinnedModelId = lastGlobalModelId || "ACH-000424";
      let highlightDisease = Boolean(lastSelectedDisease);
      let filterDiseaseOnly = false;
      let page = 0;
      let zoomLevel = 1;
      let zoomCenter = null;
      let renderedVariant = ctx.variant;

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
        cohortHost = el("div", { className: "p4-cohort-toggle", role: "group", "aria-label": "Model cohort filter" });
        return el("header", { className: "p4-module-head" },
          el("div", { className: "p4-module-head-top" },
            el("div", { className: "p4-module-title-row" },
              badge("CRISPR Chronos · DepMap 26Q1", "verified"),
              el("h2", { className: "p4-module-title" }, "CRISPR Dependency Projection")
            ),
            cohortHost
          ),
          el("p", { className: "p4-module-sub" },
            "First two principal components of DepMap Public 26Q1 CRISPRGeneEffect (Chronos). Outlined points mark verified catalog models. Distances are a linear summary and understate nonlinear structure; axes are unitless."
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
          placeholder: "Search cell line, ID, lineage, or disease…",
          "aria-label": "Search models by cell line, DepMap ID, lineage, or disease",
          onInput: (ev) => {
            searchQuery = ev.target.value;
            page = 0;
            renderContent();
          },
        });
        statusHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Find model"),
            searchInputEl
          ),
          statusHost
        );

        coverageHost = el("div", {
          className: "p4-dep-coverage",
          role: "region",
          "aria-label": "Cancer coverage context",
          style: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "8px 16px",
            padding: "10px 14px",
            background: "#F9FAFB",
            border: "1px solid #E5E7EB",
            borderRadius: "10px",
            fontSize: "12.5px",
            lineHeight: "1.45",
            color: "#374151",
          },
        });
        chipsHost = el("div", { className: "p4-lineage-chips", role: "group", "aria-label": "Lineage palette filter" });
        archivalHost = el("div", { className: "p4-archival-slot" });
        viewHost = el("div", { className: "p4-umap-view p4-umap-canvas-wrap" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Pinned model details" });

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
              page = 0;
              renderContent();
            },
          }, `All ${totalCount.toLocaleString()} DepMap 26Q1`),
          el("button", {
            type: "button",
            className: "cme-btn p4-cohort-btn",
            "aria-pressed": String(peddepOnly),
            onClick: () => {
              peddepOnly = true;
              page = 0;
              renderContent();
            },
          }, `PedDep 2021 Spotlight (${peddepMappedCount}/${peddepTotal})`)
        );
      }

      function renderArchivalNotice(unmappedArchival, emb) {
        if (!archivalHost) return;
        const showNotice = ctx.variant === "peddep-spotlight" || peddepOnly;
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
          "aria-label": "PedDep 2021 cohort reconciliation notice",
        },
        el("div", { className: "p4-archival-head" },
          badge("Cohort Reconciliation", "warning"),
          el("strong", null,
            `${peddepMapped} of ${peddepTotal} PedDep 2021 models mapped in 26Q1 CRISPR Chronos projection; ${orderedArchival.length} archival 20Q1 models lack 26Q1 coordinates:`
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
            ? ` · + ${archivalHits.length} archival 20Q1 line${archivalHits.length === 1 ? "" : "s"}: ${archivalNames}`
            : "";
          readoutTail = ` · ${embHits.length} mapped DepMap 26Q1 cell line${embHits.length === 1 ? "" : "s"} · ${peddepHits} in PedDep 2021 · ${catalogHits} in verified catalog${archivalSuffix}`;
        } else {
          const archivalPart = archivalHits.length
            ? `${archivalHits.length} archival 20Q1 line${archivalHits.length === 1 ? "" : "s"}: ${archivalNames}; `
            : "";
          const mapScope = peddepOnly
            ? `${emb.models.filter((m) => m.inPeddep).length.toLocaleString()}-line PedDep 2021 map`
            : `full ${emb.models.length.toLocaleString()}-line map`;
          readoutTail = ` · Not documented under this exact disease label in DepMap 26Q1 (${archivalPart}missing coverage is not zero — showing ${mapScope}).`;
        }

        const summaryNode = el("p", {
          className: "p4-dep-coverage-text",
          style: { margin: "0", color: "#374151" },
        },
        "Focus cancer: ",
        el("strong", { style: { color: "#111827", fontWeight: "600" } }, focusDisease),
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
                "aria-label": `Highlight ${focusDisease} models`,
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
                "aria-label": `Only show ${focusDisease} models`,
                onChange: (ev) => {
                  filterDiseaseOnly = Boolean(ev.target.checked);
                  page = 0;
                  renderContent();
                },
              }),
              `Only show ${focusDisease}`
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
            el("div", {
              className: "p4-dep-coverage-actions",
              style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 12px" },
            }, ...actionNodes)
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
          el("button", {
            type: "button",
            className: "p4-lineage-chip",
            dataset: { lineage: "__all__", color: "" },
            "aria-pressed": String(activeLineage === "__all__"),
            onClick: () => {
              activeLineage = "__all__";
              page = 0;
              renderContent();
            },
          }, `All lineages (${cohortModels.length})`),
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
                page = 0;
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
              page = 0;
              renderContent();
            },
          },
          el("span", {
            className: "p4-chip-swatch",
            style: { backgroundColor: OTHER_LINEAGE_COLOR },
            "aria-hidden": "true",
          }),
          `Other lineages (${otherCount})`),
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
              el("h3", null, "Model Inspector"),
              el("p", null, "Select or press Enter on any point or table row to inspect model provenance, Chronos coordinates, and shortlist status.")
            )
          );
          return;
        }

        const name = embModel?.cellLine || auditModel?.name || activeId;
        const lineage = embModel?.lineage || auditModel?.lineage || "Not documented";
        const disease = embModel?.disease || auditModel?.disease || "Not documented";
        const color = colorForLineage(paletteMap, lineage);
        const isPeddep = Boolean(embModel?.inPeddep || auditModel);
        const isMapped26Q1 = Boolean(embModel);
        const isCatalog = Boolean(embModel?.inCatalog);
        const isUnmappedArchival = Boolean(auditModel && !auditModel.mapped);
        const isDiseaseMatch = Boolean(selectedDisease && ctx.data.matchDisease(disease, selectedDisease));

        const badgeRow = [
          isMapped26Q1 ? badge("Measured in cell lines · DepMap 26Q1", "verified") : null,
          isPeddep ? badge("PedDep 2021", "info") : null,
          isCatalog ? badge("Verified catalog", "verified") : null,
          isUnmappedArchival ? badge(`Archival ${auditModel.annotationRelease || "20Q1"} (unmapped in 26Q1)`, "warning") : null,
          auditModel?.availability === "listed" ? badge(`Repository: ${auditModel.repository || "Listed"}`, "verified") : null,
          isDiseaseMatch ? badge("Matches disease focus", "info") : null,
        ].filter(Boolean);

        const provenanceText = isUnmappedArchival
          ? `PedDep 2021 (archival ${auditModel.annotationRelease || "20Q1"})`
          : (isPeddep
              ? "Measured in cell lines · DepMap 26Q1 & PedDep 2021"
              : "Measured in cell lines · DepMap 26Q1");

        const repoNode = auditModel?.repositoryUrl
          ? link(`${auditModel.repository || "View listing"} ↗`, auditModel.repositoryUrl)
          : (auditModel?.repository
              ? auditModel.repository
              : (isCatalog ? "Verified catalog" : "Not documented"));

        const coordText = embModel
          ? `PC1 ${formatNum(embModel.x, 3)} · PC2 ${formatNum(embModel.y, 3)}`
          : `Not documented in 26Q1 (archival ${auditModel?.annotationRelease || "20Q1"})`;

        inspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, "Pinned Model Inspector"),
              el("h3", { className: "p4-inspector-title" }, name),
              el("div", { className: "p4-inspector-meta" }, el("code", null, activeId))
            ),
            el("div", { className: "p4-inspector-meta" }, ...badgeRow)
          ),
          el("div", { className: "p4-kv-grid" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Lineage"),
              el("strong", null,
                el("span", {
                  className: "p4-chip-swatch",
                  style: { display: "inline-block", marginRight: "6px", backgroundColor: color },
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
              el("span", null, "Coordinates"),
              el("strong", null, coordText)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Provenance"),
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
              onClick: () => ctx.state.set({ selectedDisease: disease }),
            }, `Focus ${disease}`) : null
          )
        );
      }

      function renderScatterPlot(displayModels, isHighlightedFn, isDiseaseHitFn, activeId, lookups) {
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
              el("p", null, "No mapped models match the current cohort, search, lineage, and disease filters."),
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
              }, "Reset local filters")
            )
          );
          return;
        }

        const width = 760;
        const height = 520;
        const padL = 52;
        const padR = 20;
        const padT = 20;
        const padB = 44;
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

        const defaultPeekText = activeEmbModel
          ? `Pinned: ${activeEmbModel.cellLine} (${activeEmbModel.id}) · ${activeEmbModel.disease} · Hover any dot to preview`
          : "Hover or tab any point to preview · Click to pin";
        peekHost = el("span", { className: "p4-umap-peek", "aria-live": "polite" }, defaultPeekText);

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

        const zoomControls = el("div", { className: "p4-umap-zoom-controls", role: "group", "aria-label": "Scatter plot zoom and pan" },
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "out" },
            "aria-label": "Zoom out scatter plot",
            disabled: zoomLevel <= 1,
            onClick: () => setZoomAt(ZOOM_STEPS[Math.max(0, zoomIdx - 1)]),
          }, "−"),
          el("span", { className: "p4-zoom-readout" }, `${Math.round(zoomLevel * 100)}%`),
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "in" },
            "aria-label": "Zoom in scatter plot",
            disabled: zoomIdx >= ZOOM_STEPS.length - 1,
            onClick: () => setZoomAt(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIdx + 1)]),
          }, "+"),
          el("button", {
            type: "button",
            className: "p4-zoom-btn",
            dataset: { zoomAction: "pinned" },
            "aria-label": "Zoom into pinned model",
            disabled: !activeEmbModel,
            onClick: () => {
              if (activeEmbModel) setZoomAt(2.5, { x: activeEmbModel.x, y: activeEmbModel.y });
            },
          }, "Zoom to pinned"),
          zoomLevel > 1 ? el("span", { className: "p4-umap-pan-group" },
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "left" },
              "aria-label": "Pan scatter plot left",
              onClick: () => panBy(-0.25, 0),
            }, "←"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "up" },
              "aria-label": "Pan scatter plot up",
              onClick: () => panBy(0, 0.25),
            }, "↑"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "down" },
              "aria-label": "Pan scatter plot down",
              onClick: () => panBy(0, -0.25),
            }, "↓"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn p4-pan-btn",
              dataset: { zoomAction: "right" },
              "aria-label": "Pan scatter plot right",
              onClick: () => panBy(0.25, 0),
            }, "→"),
            el("button", {
              type: "button",
              className: "p4-zoom-btn",
              dataset: { zoomAction: "reset" },
              "aria-label": "Reset scatter plot zoom",
              onClick: () => setZoomAt(1, null),
            }, "Reset")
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

        // Zero reference hairlines
        if (minX <= 0 && maxX >= 0) {
          const zx = sx(0).toFixed(1);
          svgChildren.push(svgEl("line", {
            x1: zx, y1: String(padT), x2: zx, y2: String(height - padB),
            stroke: "#E5E7EB", "stroke-width": "1", "stroke-dasharray": "4 4",
          }));
        }
        if (minY <= 0 && maxY >= 0) {
          const zy = sy(0).toFixed(1);
          svgChildren.push(svgEl("line", {
            x1: String(padL), y1: zy, x2: String(width - padR), y2: zy,
            stroke: "#E5E7EB", "stroke-width": "1", "stroke-dasharray": "4 4",
          }));
        }

        // Axis ticks & labels
        for (const frac of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const vx = minX + frac * (maxX - minX);
          const vy = minY + frac * (maxY - minY);
          const px = sx(vx).toFixed(1);
          const py = sy(vy).toFixed(1);
          svgChildren.push(
            svgEl("text", {
              x: px,
              y: String(height - padB + 17),
              "text-anchor": "middle",
              fill: "#6B7280",
              "font-size": "12",
            }, formatNum(vx, 1)),
            svgEl("text", {
              x: String(padL - 8),
              y: String(Number(py) + 4),
              "text-anchor": "end",
              fill: "#6B7280",
              "font-size": "12",
            }, formatNum(vy, 1))
          );
        }

        svgChildren.push(
          svgEl("text", {
            x: String((padL + width - padR) / 2),
            y: String(height - 8),
            "text-anchor": "middle",
            fill: "#111827",
            "font-size": "13",
            "font-weight": "600",
          }, "PC1 (Chronos · unitless)"),
          svgEl("text", {
            x: "16",
            y: String((padT + height - padB) / 2),
            "text-anchor": "middle",
            fill: "#111827",
            "font-size": "13",
            "font-weight": "600",
            transform: `rotate(-90 16 ${(padT + height - padB) / 2})`,
          }, "PC2 (Chronos · unitless)")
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

        const zoomScale = Math.min(1.35, 1 + (zoomLevel - 1) * 0.14);
        const isCompactSubset = displayModels.length <= 160;
        const pointNodes = [];

        const showPeekForModel = (m) => {
          if (peekHost) {
            peekHost.textContent = `${m.cellLine} (${m.id}) · ${m.disease} · ${m.lineage} · PC1 ${formatNum(m.x, 2)}, PC2 ${formatNum(m.y, 2)}`;
          }
        };

        for (const m of orderedPoints) {
          const isMatched = isHighlightedFn(m);
          const isDiseaseHit = isDiseaseHitFn(m);
          const isSelected = m.id === activeId;
          const color = colorForLineage(paletteMap, m.lineage);
          const cx = sx(m.x).toFixed(1);
          const cy = sy(m.y).toFixed(1);

          let baseR;
          if (isSelected) baseR = 9.2;
          else if (m.inCatalog) baseR = 8.4;
          else if (isMatched) baseR = (isCompactSubset || isDiseaseHit) ? 6.4 : 5.2;
          else baseR = 4.4;
          const r = (baseR * zoomScale).toFixed(1);

          const opacity = isSelected ? "1" : (isMatched ? "0.90" : (m.inCatalog ? "0.70" : "0.16"));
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
            m.inCatalog ? "Verified catalog" : null,
            m.inPeddep ? "PedDep 2021" : null,
            `PC1 ${formatNum(m.x, 2)}`,
            `PC2 ${formatNum(m.y, 2)}`,
          ].filter(Boolean).join(", ");

          pointNodes.push(svgEl("circle", {
            cx,
            cy,
            r,
            fill: color,
            "fill-opacity": opacity,
            stroke: m.inCatalog ? "#192e2b" : ((isSelected || isDiseaseHit) ? "#0066CC" : "#ffffff"),
            "stroke-width": m.inCatalog ? "2.6" : ((isSelected || isDiseaseHit) ? "1.9" : "1.0"),
            "stroke-opacity": isMatched || m.inCatalog || isSelected ? "1" : "0.25",
            className: classes,
            tabindex: "0",
            role: "button",
            "aria-label": aria,
            "aria-pressed": String(isSelected),
            "data-model-id": m.id,
            "data-in-catalog": String(Boolean(m.inCatalog)),
            "data-lineage": m.lineage,
            "data-color": color,
            onMouseEnter: () => showPeekForModel(m),
            onFocus: () => showPeekForModel(m),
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

        svgChildren.push(svgEl("g", { "clip-path": `url(#${clipId})` }, ...pointNodes));

        let dragState = null;
        const svg = svgEl("svg", {
          className: `p4-umap-svg${zoomLevel > 1 ? " is-zoomed" : ""}`,
          viewBox: `0 0 ${width} ${height}`,
          role: "region",
          "aria-label": "DepMap 26Q1 CRISPR Chronos dependency scatter plot. Tab through points and press Enter or Space to pin model details.",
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
            }
          },
          onPointerUp: (ev) => {
            if (!dragState) return;
            const state = dragState;
            dragState = null;
            if (!state.moved) return;
            const rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
            const pxW = rect && rect.width ? (rect.width * (plotW / width)) : plotW;
            const pxH = rect && rect.height ? (rect.height * (plotH / height)) : plotH;
            const dx = ev.clientX - state.x;
            const dy = ev.clientY - state.y;
            zoomCenter = clampCenter(
              state.cx - (dx / pxW) * visSpanX,
              state.cy + (dy / pxH) * visSpanY,
              visSpanX,
              visSpanY
            );
            renderContent();
          },
        }, ...svgChildren);

        const legendNote = el("div", { className: "p4-svg-legend" },
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-catalog", "aria-hidden": "true" }),
            "Verified catalog model (dark #192e2b ring)"
          ),
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-selected", style: { borderColor: "#0066CC" }, "aria-hidden": "true" }),
            "Pinned model (blue #0066CC focus ring)"
          )
        );

        viewHost.replaceChildren(plotBar, svg, legendNote);

        if (focusedCircleId) {
          const target = viewHost.querySelector(`circle[data-model-id="${escapeAttr(focusedCircleId)}"]`);
          target?.focus?.({ preventScroll: true });
        } else if (focusedZoomAction) {
          const btn = viewHost.querySelector(`button.p4-zoom-btn[data-zoom-action="${escapeAttr(focusedZoomAction)}"]`);
          if (btn && !btn.disabled) btn.focus?.({ preventScroll: true });
        }
      }

      function renderAccessibleTable(matchingModels, isDiseaseHitFn, activeId, lookups) {
        viewHost.className = "p4-umap-view";
        const { el, formatNum } = ctx.ui;
        const { paletteMap } = lookups;

        const focusedBtnId = (typeof document !== "undefined" && viewHost.contains(document.activeElement))
          ? document.activeElement?.dataset?.modelId || null
          : null;

        if (!matchingModels.length) {
          viewHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, "No mapped models match the current filters."),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  activeLineage = "__all__";
                  filterDiseaseOnly = false;
                  page = 0;
                  if (searchInputEl) searchInputEl.value = "";
                  renderContent();
                },
              }, "Reset filters")
            )
          );
          return;
        }

        const sorted = matchingModels.slice().sort((a, b) => a.cellLine.localeCompare(b.cellLine));
        const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
        if (page >= totalPages) page = totalPages - 1;
        const start = page * PAGE_SIZE;
        const pageRows = sorted.slice(start, start + PAGE_SIZE);

        const thead = el("thead", null,
          el("tr", null,
            el("th", { scope: "col", className: "p4-sticky-col" }, "Model"),
            el("th", { scope: "col" }, "DepMap ID"),
            el("th", { scope: "col" }, "Lineage"),
            el("th", { scope: "col" }, "Disease"),
            el("th", { scope: "col" }, "Cohort"),
            el("th", { scope: "col" }, "Catalog"),
            el("th", { scope: "col" }, "PC1"),
            el("th", { scope: "col" }, "PC2")
          )
        );

        const tbody = el("tbody", null,
          ...pageRows.map((m) => {
            const color = colorForLineage(paletteMap, m.lineage);
            const isSelected = m.id === activeId;
            const isHit = isDiseaseHitFn(m);
            const rowClasses = [
              isHit ? "is-disease-hit is-disease-match" : "",
              isSelected ? "is-selected is-selected-row" : "",
            ].filter(Boolean).join(" ");

            return el("tr", { className: rowClasses },
              el("th", { scope: "row", className: "p4-sticky-col" },
                el("button", {
                  type: "button",
                  className: "p4-row-btn",
                  dataset: { modelId: m.id },
                  "aria-pressed": String(isSelected),
                  onClick: () => selectModel(m.id),
                }, m.cellLine)
              ),
              el("td", null, m.id),
              el("td", null,
                el("span", {
                  className: "p4-chip-swatch",
                  style: { display: "inline-block", marginRight: "6px", backgroundColor: color },
                  "aria-hidden": "true",
                }),
                m.lineage
              ),
              el("td", null, m.disease),
              el("td", null, m.inPeddep ? "PedDep 2021" : "DepMap"),
              el("td", null, m.inCatalog ? "Verified catalog" : "No"),
              el("td", null, formatNum(m.x, 3)),
              el("td", null, formatNum(m.y, 3))
            );
          })
        );

        const tableWrap = el("div", {
          className: "p4-table-scroll",
          tabindex: "0",
          "aria-label": "Paginated CRISPR dependency projection table",
        }, el("table", { className: "p4-dep-table" }, thead, tbody));

        const pager = el("div", { className: "p4-pager" },
          el("span", { className: "p4-pager-status", "aria-live": "polite" },
            `Page ${page + 1} of ${totalPages} · ${sorted.length.toLocaleString()} models`
          ),
          el("div", { className: "p4-pager-btns" },
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: page === 0,
              onClick: () => {
                page = Math.max(0, page - 1);
                renderContent();
              },
            }, "Previous"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: page >= totalPages - 1,
              onClick: () => {
                page = Math.min(totalPages - 1, page + 1);
                renderContent();
              },
            }, "Next")
          )
        );

        viewHost.replaceChildren(tableWrap, pager);

        if (focusedBtnId) {
          const btn = viewHost.querySelector(`button.p4-row-btn[data-model-id="${escapeAttr(focusedBtnId)}"]`);
          btn?.focus?.({ preventScroll: true });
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
          if (renderedVariant === "accessible-table") {
            const catalogCount = matchingModels.filter((m) => m.inCatalog).length;
            const hasTableFilter = Boolean(q || activeLineage !== "__all__" || diseaseFilterActive);
            statusHost.textContent = hasTableFilter
              ? `${matchingModels.length.toLocaleString()} matching of ${cohortModels.length.toLocaleString()} mapped · ${catalogCount} in verified catalog`
              : `${cohortModels.length.toLocaleString()} mapped models · ${catalogCount} in verified catalog`;
          } else {
            const highlightedModels = cohortModels.filter(isHighlightedFn);
            const catalogCount = highlightedModels.filter((m) => m.inCatalog).length;
            statusHost.textContent = hasActiveHighlight
              ? `${highlightedModels.length.toLocaleString()} highlighted of ${cohortModels.length.toLocaleString()} mapped · ${catalogCount} in verified catalog`
              : `${cohortModels.length.toLocaleString()} mapped models · ${catalogCount} in verified catalog`;
          }
        }

        if (renderedVariant === "accessible-table") {
          renderAccessibleTable(matchingModels, isDiseaseHitFn, activeId, lookups);
        } else {
          renderScatterPlot(displayModels, isHighlightedFn, isDiseaseHitFn, activeId, lookups);
        }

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
          const nextVariant = ctx.variant;
          if (nextVariant !== renderedVariant) {
            renderedVariant = nextVariant;
            peddepOnly = nextVariant === "peddep-spotlight";
            page = 0;
          }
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
            page = 0;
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

    validate(ctx) {
      const emb = ctx?.data?.embedding;
      if (!emb || !Array.isArray(emb.models) || emb.models.length < 1000) {
        return { ok: false, reason: `Expected DepMap 26Q1 embedding (>1000 models), found ${emb?.models?.length ?? 0}.` };
      }
      if (!Array.isArray(emb.top10Lineages) || emb.top10Lineages.length !== 10) {
        return { ok: false, reason: `Expected 10 curated top lineages, found ${emb.top10Lineages?.length ?? 0}.` };
      }
      if (!(emb.peddepIds instanceof Set) || emb.peddepIds.size !== 82) {
        return { ok: false, reason: `Expected 82 PedDep 2021 IDs, found ${emb.peddepIds?.size ?? 0}.` };
      }
      let peddepMapped = 0;
      let catalogCount = 0;
      for (const m of emb.models) {
        if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) {
          return { ok: false, reason: `Non-finite embedding coordinates for model '${m.id}'.` };
        }
        if (m.inPeddep) peddepMapped++;
        if (m.inCatalog) catalogCount++;
      }
      if (peddepMapped !== 79) {
        return { ok: false, reason: `Expected 79 mapped PedDep 2021 models, found ${peddepMapped}.` };
      }
      if (catalogCount === 0) {
        return { ok: false, reason: "Expected verified catalog models (inCatalog === true) in embedding." };
      }

      if (ctx.host) {
        const mod = ctx.host.querySelector(".p4-umap-module");
        if (!mod || !mod.textContent.trim()) {
          return { ok: false, reason: "Missing or empty .p4-umap-module DOM." };
        }
        const chips = mod.querySelectorAll(".p4-lineage-chips .p4-lineage-chip");
        if (chips.length !== 12) {
          return { ok: false, reason: `Expected 12 lineage filter chips (All + 10 curated + Other), found ${chips.length}.` };
        }
        const otherChip = mod.querySelector('.p4-lineage-chip[data-lineage="__other__"]');
        if (!otherChip || otherChip.getAttribute("data-color") !== OTHER_LINEAGE_COLOR) {
          return { ok: false, reason: `Missing Other lineages fallback chip with color ${OTHER_LINEAGE_COLOR}.` };
        }
        if (!mod.querySelector(".p4-dep-coverage")) {
          return { ok: false, reason: "Missing .p4-dep-coverage context strip." };
        }
        if (!mod.querySelector(".p4-inspector-card")) {
          return { ok: false, reason: "Missing .p4-inspector-card DOM." };
        }
        if (ctx.variant === "accessible-table") {
          const tbl = mod.querySelector(".p4-dep-table");
          const pager = mod.querySelector(".p4-pager");
          if (!tbl || !tbl.querySelectorAll("tbody tr").length || !pager) {
            return { ok: false, reason: "accessible-table variant missing .p4-dep-table rows or .p4-pager." };
          }
        } else {
          const svg = mod.querySelector("svg.p4-umap-svg");
          const circles = svg ? svg.querySelectorAll("circle[data-model-id]") : [];
          if (!svg || !circles.length) {
            return { ok: false, reason: "Scatter plot variant missing SVG <circle data-model-id> points." };
          }
          const catalogCircles = svg.querySelectorAll('circle[data-in-catalog="true"]');
          if (!catalogCircles.length) {
            return { ok: false, reason: "Scatter plot missing catalog-outlined <circle data-in-catalog='true'> points." };
          }
        }
        if (ctx.variant === "peddep-spotlight") {
          const notice = mod.querySelector('.p4-archival-notice[data-p4-peddep-notice="true"]');
          const txt = mod.textContent;
          for (const token of ["TTC642", "R262", "RH18DM", "79", "82"]) {
            if (!txt.includes(token)) {
              return { ok: false, reason: `peddep-spotlight missing '${token}' in reconciliation notice.` };
            }
          }
          if (!notice) {
            return { ok: false, reason: "peddep-spotlight missing .p4-archival-notice." };
          }
        }
      }

      return { ok: true };
    },
  });
})();
