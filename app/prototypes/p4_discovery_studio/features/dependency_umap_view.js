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
      let highlightDisease = true;
      let filterDiseaseOnly = false;
      let page = 0;

      const initialState = ctx.state?.get?.() || {};
      let lastGlobalModelId = initialState.selectedModelId || "";
      let pinnedModelId = lastGlobalModelId || "ACH-000424";
      let renderedVariant = ctx.variant;

      let rootEl = null;
      let cohortHost = null;
      let archivalHost = null;
      let diseaseHost = null;
      let chipsHost = null;
      let statusHost = null;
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

        diseaseHost = el("div", { className: "p4-disease-bar" });
        chipsHost = el("div", { className: "p4-lineage-chips", role: "group", "aria-label": "Lineage palette filter" });
        archivalHost = el("div", { className: "p4-archival-slot" });
        viewHost = el("div", { className: "p4-umap-view p4-umap-canvas-wrap" });
        inspectorHost = el("aside", { className: "p4-inspector-card", "aria-label": "Pinned model details" });

        return el("div", { className: "p4-umap-shell" },
          toolbar,
          diseaseHost,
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

      function renderDiseaseBar(selectedDisease, hitCount) {
        if (!diseaseHost) return;
        if (!selectedDisease) {
          diseaseHost.hidden = true;
          diseaseHost.replaceChildren();
          return;
        }
        diseaseHost.hidden = false;
        const { el, badge } = ctx.ui;
        const hlId = ctx.uid("umap-hl-disease");
        const fltId = ctx.uid("umap-flt-disease");

        diseaseHost.replaceChildren(
          badge(`Active disease: ${selectedDisease} (${hitCount} in cohort)`, "info"),
          el("label", { className: "p4-toggle-label", htmlFor: hlId },
            el("input", {
              id: hlId,
              type: "checkbox",
              checked: highlightDisease,
              "aria-label": "Highlight active disease models",
              onChange: (ev) => {
                highlightDisease = Boolean(ev.target.checked);
                renderContent();
              },
            }),
            "Highlight active disease"
          ),
          el("label", { className: "p4-toggle-label", htmlFor: fltId },
            el("input", {
              id: fltId,
              type: "checkbox",
              checked: filterDiseaseOnly,
              "aria-label": "Filter projection to active disease models only",
              onChange: (ev) => {
                filterDiseaseOnly = Boolean(ev.target.checked);
                page = 0;
                renderContent();
              },
            }),
            "Filter to active disease"
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              filterDiseaseOnly = false;
              ctx.state.set({ selectedDisease: "" });
            },
          }, "Clear disease focus")
        );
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
        const lineage = embModel?.lineage || auditModel?.lineage || "Unknown";
        const disease = embModel?.disease || auditModel?.disease || "Unknown";
        const color = colorForLineage(paletteMap, lineage);
        const isPeddep = Boolean(embModel?.inPeddep || auditModel);
        const isCatalog = Boolean(embModel?.inCatalog);
        const isDiseaseMatch = Boolean(selectedDisease && ctx.data.matchDisease(disease, selectedDisease));

        const badgeRow = [
          isPeddep ? badge("PedDep 2021", "info") : badge("DepMap 26Q1", "unknown"),
          isCatalog ? badge("Verified catalog", "verified") : null,
          auditModel && !auditModel.mapped ? badge(`Archival ${auditModel.annotationRelease || "20Q1"} (unmapped in 26Q1)`, "warning") : null,
          auditModel?.availability === "listed" ? badge(`Repository: ${auditModel.repository || "Listed"}`, "verified") : null,
          isDiseaseMatch ? badge("Matches disease focus", "info") : null,
        ].filter(Boolean);

        const repoNode = auditModel?.repositoryUrl
          ? link(`${auditModel.repository || "View listing"} ↗`, auditModel.repositoryUrl)
          : (auditModel ? (auditModel.availability === "unknown" ? "Repository listing unchecked" : (auditModel.repository || "—")) : "DepMap Public 26Q1");

        const coordText = embModel
          ? `PC1 ${formatNum(embModel.x, 3)} · PC2 ${formatNum(embModel.y, 3)}`
          : "No 26Q1 Chronos coordinates (archival 20Q1)";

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
              el("strong", null, repoNode)
            )
          ),
          el("div", { className: "p4-inspector-actions" },
            el("button", {
              type: "button",
              className: `cme-btn ${inShortlist ? "cme-btn-primary" : "cme-btn-secondary"}`,
              "aria-pressed": String(inShortlist),
              onClick: () => ctx.state.toggleShortlist(activeId),
            }, inShortlist ? "In Shortlist ✓" : "Add to Shortlist"),
            disease && disease !== "Unknown" ? el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => ctx.state.set({ selectedDisease: disease }),
            }, "Focus disease") : null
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

        if (!displayModels.length) {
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
                  if (searchInputEl) searchInputEl.value = "";
                  renderContent();
                },
              }, "Reset local filters")
            )
          );
          return;
        }

        const width = 920;
        const height = 520;
        const padL = 56;
        const padR = 24;
        const padT = 24;
        const padB = 46;

        const allModels = emb.models || [];
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const m of allModels) {
          if (m.x < minX) minX = m.x;
          if (m.x > maxX) maxX = m.x;
          if (m.y < minY) minY = m.y;
          if (m.y > maxY) maxY = m.y;
        }
        if (!Number.isFinite(minX)) {
          minX = -10;
          maxX = 10;
          minY = -10;
          maxY = 10;
        }
        const spanX = (maxX - minX) || 1;
        const spanY = (maxY - minY) || 1;
        minX -= spanX * 0.04;
        maxX += spanX * 0.04;
        minY -= spanY * 0.04;
        maxY += spanY * 0.04;

        const sx = (v) => padL + ((v - minX) / (maxX - minX)) * (width - padL - padR);
        const sy = (v) => (height - padB) - ((v - minY) / (maxY - minY)) * (height - padT - padB);

        const svgChildren = [];

        // Background frame
        svgChildren.push(svgEl("rect", {
          x: String(padL),
          y: String(padT),
          width: String(width - padL - padR),
          height: String(height - padT - padB),
          fill: "#fcfdfb",
          stroke: "#d9e2dc",
          "stroke-width": "1",
          rx: "6",
        }));

        // Zero reference hairlines
        if (minX <= 0 && maxX >= 0) {
          const zx = sx(0).toFixed(1);
          svgChildren.push(svgEl("line", {
            x1: zx, y1: String(padT), x2: zx, y2: String(height - padB),
            stroke: "#dce5df", "stroke-width": "1", "stroke-dasharray": "4 4",
          }));
        }
        if (minY <= 0 && maxY >= 0) {
          const zy = sy(0).toFixed(1);
          svgChildren.push(svgEl("line", {
            x1: String(padL), y1: zy, x2: String(width - padR), y2: zy,
            stroke: "#dce5df", "stroke-width": "1", "stroke-dasharray": "4 4",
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
              y: String(height - padB + 16),
              "text-anchor": "middle",
              fill: "#536864",
              "font-size": "11",
            }, formatNum(vx, 1)),
            svgEl("text", {
              x: String(padL - 8),
              y: String(Number(py) + 4),
              "text-anchor": "end",
              fill: "#536864",
              "font-size": "11",
            }, formatNum(vy, 1))
          );
        }

        svgChildren.push(
          svgEl("text", {
            x: String((padL + width - padR) / 2),
            y: String(height - 8),
            "text-anchor": "middle",
            fill: "#192e2b",
            "font-size": "12",
            "font-weight": "600",
          }, "PC1 (Chronos · unitless)"),
          svgEl("text", {
            x: "16",
            y: String((padT + height - padB) / 2),
            "text-anchor": "middle",
            fill: "#192e2b",
            "font-size": "12",
            "font-weight": "600",
            transform: `rotate(-90 16 ${(padT + height - padB) / 2})`,
          }, "PC2 (Chronos · unitless)")
        );

        // Paint order: dimmed non-catalog -> matched non-catalog -> selected non-catalog -> dimmed catalog -> matched catalog -> emerald halo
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

        for (const m of orderedPoints) {
          const isMatched = isHighlightedFn(m);
          const isDiseaseHit = isDiseaseHitFn(m);
          const isSelected = m.id === activeId;
          const color = colorForLineage(paletteMap, m.lineage);
          const cx = sx(m.x).toFixed(1);
          const cy = sy(m.y).toFixed(1);
          const r = isSelected ? "7.2" : (m.inCatalog ? "6.5" : "3.6");
          const opacity = isSelected ? "1" : (isMatched ? "0.92" : (m.inCatalog ? "0.65" : "0.20"));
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

          svgChildren.push(svgEl("circle", {
            cx,
            cy,
            r,
            fill: color,
            "fill-opacity": opacity,
            stroke: m.inCatalog ? "#192e2b" : (isDiseaseHit ? "#11634f" : "#ffffff"),
            "stroke-width": m.inCatalog ? "2.4" : (isDiseaseHit ? "1.6" : "0.6"),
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
          svgChildren.push(svgEl("circle", {
            className: "p4-focus-halo",
            cx: sx(haloTarget.x).toFixed(1),
            cy: sy(haloTarget.y).toFixed(1),
            r: "11",
            fill: "none",
            stroke: "#11634f",
            "stroke-width": "2.4",
            "pointer-events": "none",
          }));
        }

        const svg = svgEl("svg", {
          className: "p4-umap-svg",
          viewBox: `0 0 ${width} ${height}`,
          role: "region",
          "aria-label": "DepMap 26Q1 CRISPR Chronos dependency scatter plot. Tab through points and press Enter or Space to pin model details.",
        }, ...svgChildren);

        const legendNote = el("div", { className: "p4-svg-legend" },
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-catalog", "aria-hidden": "true" }),
            "Verified catalog model (dark #192e2b ring, painted above background)"
          ),
          el("span", { className: "p4-svg-key" },
            el("span", { className: "p4-key-selected", "aria-hidden": "true" }),
            "Selected / pinned model (emerald #11634f halo)"
          )
        );

        viewHost.replaceChildren(svg, legendNote);

        if (focusedCircleId) {
          const target = viewHost.querySelector(`circle[data-model-id="${escapeAttr(focusedCircleId)}"]`);
          if (target && typeof target.focus === "function") {
            target.focus({ preventScroll: true });
          }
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
          if (btn && typeof btn.focus === "function") btn.focus({ preventScroll: true });
        }
      }

      function renderContent() {
        const lookups = getDataLookups();
        const { emb, auditById, unmappedArchival, paletteMap } = lookups;
        const st = ctx.state?.get?.() || {};
        const selectedDisease = st.selectedDisease || "";

        renderCohortToggle(emb);
        renderArchivalNotice(unmappedArchival, emb);

        const cohortModels = peddepOnly
          ? emb.models.filter((m) => m.inPeddep)
          : emb.models;

        const top10Set = new Set(emb.top10Lineages || []);
        const q = searchQuery.trim().toLowerCase();
        const diseaseHitsInCohort = selectedDisease
          ? cohortModels.filter((m) => ctx.data.matchDisease(m.disease, selectedDisease))
          : [];

        renderDiseaseBar(selectedDisease, diseaseHitsInCohort.length);
        renderLineageChips(cohortModels, emb, paletteMap);

        const isDiseaseHitFn = (m) => Boolean(selectedDisease && highlightDisease && ctx.data.matchDisease(m.disease, selectedDisease));

        const matchesLocalFilters = (m) => {
          if (activeLineage === "__other__" && top10Set.has(m.lineage)) return false;
          if (activeLineage !== "__all__" && activeLineage !== "__other__" && m.lineage !== activeLineage) return false;
          if (filterDiseaseOnly && selectedDisease && !ctx.data.matchDisease(m.disease, selectedDisease)) return false;
          if (q) {
            const hay = `${m.cellLine} ${m.id} ${m.lineage} ${m.disease}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        };

        const displayModels = (filterDiseaseOnly && selectedDisease)
          ? cohortModels.filter((m) => ctx.data.matchDisease(m.disease, selectedDisease))
          : cohortModels;

        const matchingModels = cohortModels.filter(matchesLocalFilters);
        const hasActiveFilter = Boolean(q || activeLineage !== "__all__" || (selectedDisease && (highlightDisease || filterDiseaseOnly)));
        const isHighlightedFn = (m) => {
          if (!matchesLocalFilters(m)) return false;
          if (selectedDisease && highlightDisease && !filterDiseaseOnly && !q && activeLineage === "__all__") {
            return ctx.data.matchDisease(m.disease, selectedDisease);
          }
          return true;
        };

        const activeId = (pinnedModelId && (emb.byId?.has(pinnedModelId) || auditById.has(pinnedModelId)))
          ? pinnedModelId
          : (st.selectedModelId && (emb.byId?.has(st.selectedModelId) || auditById.has(st.selectedModelId))
              ? st.selectedModelId
              : (matchingModels[0]?.id || cohortModels[0]?.id || ""));

        if (statusHost) {
          const catalogCount = matchingModels.filter((m) => m.inCatalog).length;
          statusHost.textContent = hasActiveFilter
            ? `${matchingModels.length.toLocaleString()} highlighted of ${cohortModels.length.toLocaleString()} mapped · ${catalogCount} in verified catalog`
            : `${cohortModels.length.toLocaleString()} mapped models · ${catalogCount} in verified catalog`;
        }

        if (renderedVariant === "accessible-table") {
          renderAccessibleTable(matchingModels, isDiseaseHitFn, activeId, lookups);
        } else {
          renderScatterPlot(displayModels, isHighlightedFn, isDiseaseHitFn, activeId, lookups);
        }

        renderInspector(activeId, lookups, selectedDisease);
      }

      rootEl = ctx.ui.el("div", { className: "p4-module p4-umap-module" },
        buildHeader(),
        buildControls()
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
          renderContent();
        },
        unmount() {
          rootEl = null;
          cohortHost = null;
          archivalHost = null;
          diseaseHost = null;
          chipsHost = null;
          statusHost = null;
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
