(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p3_trajectory_forecaster/features/media_recommender.js.");
  }

  const FEATURE_ID = "p3-media-recommender";
  const PROTOTYPE_ID = "p3_trajectory_forecaster";

  const QUICK_WORKBENCH_INGREDIENTS = [
    "Y-27632 (ROCK inhibitor)",
    "R-spondin 1 CM",
    "Noggin",
    "FBS",
    "B-27",
    "EGF",
    "A83-01",
    "Wnt3A CM",
  ];

  const QUICK_INDEX_CHIPS = [
    "Y-27632",
    "R-spondin 1",
    "Noggin",
    "FBS",
    "B-27",
  ];

  function displayCell(value) {
    const str = String(value ?? "").trim();
    return str || "—";
  }

  function getMatrixSet(mediaMatrix, mediaComposition, mediumName) {
    if (mediaMatrix?.byMedium && mediaMatrix.byMedium.has(mediumName)) {
      return mediaMatrix.byMedium.get(mediumName);
    }
    const compRows = mediaComposition?.byMedium?.get(mediumName) || [];
    return new Set(compRows.map((r) => r.reagent).filter(Boolean));
  }

  function buildMediumMeta(mediumName, mediaMatrix, mediaComposition) {
    const compRows = mediaComposition?.byMedium?.get(mediumName) || [];
    const first = compRows[0] || {};
    const matrixSet = getMatrixSet(mediaMatrix, mediaComposition, mediumName);
    return {
      medium: mediumName,
      fullName: displayCell(first.fullName),
      sop: displayCell(first.sop),
      version: displayCell(first.version),
      date: displayCell(first.date),
      presentCount: matrixSet.size,
      compCount: compRows.length,
    };
  }

  function computeDiff(setA, setB) {
    const shared = [];
    const onlyA = [];
    const onlyB = [];
    for (const ing of setA) {
      if (setB.has(ing)) shared.push(ing);
      else onlyA.push(ing);
    }
    for (const ing of setB) {
      if (!setA.has(ing)) onlyB.push(ing);
    }
    shared.sort((a, b) => a.localeCompare(b));
    onlyA.sort((a, b) => a.localeCompare(b));
    onlyB.sort((a, b) => a.localeCompare(b));
    const unionCount = shared.length + onlyA.length + onlyB.length;
    const jaccardPct = unionCount > 0 ? (shared.length / unionCount) * 100 : 0;
    return { shared, onlyA, onlyB, unionCount, jaccardPct };
  }

  function buildRecipeCsv(rows, ui) {
    const headers = [
      "Medium",
      "Reagent",
      "Type",
      "Final Conc.",
      "Manufacturer",
      "Catalog No.",
      "SOP",
      "Ver.",
    ];
    const lines = [headers.map((h) => ui.escapeCsvCell(h)).join(",")];
    for (const r of rows) {
      lines.push([
        r.medium,
        r.reagent,
        r.type || "",
        r.concentration || "",
        r.manufacturer || "",
        r.catalogNo || "",
        r.sop || "",
        r.version || "",
      ].map((v) => ui.escapeCsvCell(v)).join(","));
    }
    return lines.join("\n");
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Media & Reagent Recommender",
    slot: "secondary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let unmounted = false;

      const mediaListInit = Array.isArray(initialCtx.data?.mediaMatrix?.media)
        ? initialCtx.data.mediaMatrix.media
        : [];

      let mediumA = mediaListInit.includes("OPAC") ? "OPAC" : (mediaListInit[0] || "");
      let mediumB = mediaListInit.includes("M26+") ? "M26+" : "";
      const requiredIngredients = new Set();

      let statusMessage = "";

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-media-panel",
        "aria-label": "Culture media recipe comparison",
      });
      container.replaceChildren(root);

      function renderMetaCard(meta, slotLabel, el, badge) {
        return el("article", { className: "p3-meta-card p3-media-meta-card", dataset: { slot: slotLabel } },
          el("div", { className: "p3-media-meta-head" },
            badge(slotLabel, slotLabel === "Medium A" ? "verified" : "info"),
            el("strong", { className: "p3-media-code" }, meta.medium),
            el("span", { className: "p3-media-sop" }, meta.sop)
          ),
          el("p", { className: "p3-media-fullname" }, meta.fullName === "—" ? "No full name recorded in SOP sheet" : meta.fullName),
          el("div", { className: "p3-media-meta-stats p3-num" },
            el("span", null, `Matrix ingredients: ${meta.presentCount}`),
            el("span", null, `Composition rows: ${meta.compCount}`),
            el("span", null, `Ver. ${meta.version} · ${meta.date}`)
          )
        );
      }

      function renderDiffColumn(title, items, bucketKey, el) {
        return el("section", { className: `p3-diff-bucket p3-diff-col`, dataset: { bucket: bucketKey } },
          el("div", { className: "p3-diff-col-head" },
            el("strong", null, title),
            el("span", { className: "p3-diff-count p3-num" }, String(items.length))
          ),
          items.length
            ? el("ul", { className: "p3-pill-list" },
              ...items.map((ing) =>
                el("li", { className: "p3-pill" }, ing)
              )
            )
            : el("p", { className: "p3-muted" }, "None")
        );
      }

      function renderCompositionTable(rows, ariaLabel, ui) {
        const { el } = ui;
        return el("div", { className: "p3-table-wrap" },
          el("table", { className: "p3-table", "aria-label": ariaLabel },
            el("thead", null,
              el("tr", null,
                el("th", { scope: "col" }, "Medium"),
                el("th", { scope: "col" }, "Reagent"),
                el("th", { scope: "col" }, "Type"),
                el("th", { scope: "col" }, "Final Conc."),
                el("th", { scope: "col" }, "Manufacturer"),
                el("th", { scope: "col" }, "Catalog No."),
                el("th", { scope: "col" }, "SOP"),
                el("th", { scope: "col" }, "Ver.")
              )
            ),
            el("tbody", null,
              ...(rows.length
                ? rows.map((r) =>
                  el("tr", null,
                    el("th", { scope: "row" }, displayCell(r.medium)),
                    el("td", null, displayCell(r.reagent)),
                    el("td", null, displayCell(r.type)),
                    el("td", { className: "p3-num" }, displayCell(r.concentration)),
                    el("td", null, displayCell(r.manufacturer)),
                    el("td", null, displayCell(r.catalogNo)),
                    el("td", null, displayCell(r.sop)),
                    el("td", { className: "p3-num" }, displayCell(r.version))
                  )
                )
                : [el("tr", null, el("td", { colSpan: 8 }, "No composition lines recorded for this medium."))])
            )
          )
        );
      }

      function renderRecipeCompare(mediaMatrix, mediaComposition, ui, uid) {
        const { el, badge, formatNum } = ui;
        const allMedia = Array.isArray(mediaMatrix.media) ? mediaMatrix.media : [];
        const allIngredients = Array.isArray(mediaMatrix.ingredients) ? mediaMatrix.ingredients : [];

        if (!allMedia.includes(mediumA)) {
          mediumA = allMedia.includes("OPAC") ? "OPAC" : (allMedia[0] || "");
        }
        if (mediumB && !allMedia.includes(mediumB)) {
          mediumB = "";
        }

        const quickChips = QUICK_WORKBENCH_INGREDIENTS.filter((ing) => allIngredients.includes(ing));
        const ingSelectId = uid("add-ingredient");
        const ingSelect = el("select", {
          id: ingSelectId,
          value: "",
          onChange: (ev) => {
            const val = ev.target.value;
            if (val) {
              requiredIngredients.add(val);
              ev.target.value = "";
              render();
            }
          },
        },
        el("option", { value: "" }, `Pick from ${allIngredients.length} recorded ingredients…`),
        ...allIngredients.slice().sort((a, b) => a.localeCompare(b)).map((ing) =>
          el("option", {
            value: ing,
            disabled: requiredIngredients.has(ing),
          }, requiredIngredients.has(ing) ? `${ing} (required)` : ing)
        ));

        const matchingMedia = allMedia.filter((m) => {
          const set = getMatrixSet(mediaMatrix, mediaComposition, m);
          for (const req of requiredIngredients) {
            if (!set.has(req)) return false;
          }
          return true;
        });

        const activeCustomPills = Array.from(requiredIngredients).map((ing) =>
          el("button", {
            type: "button",
            className: "p3-chip",
            "aria-pressed": "true",
            "aria-label": `Remove required ingredient ${ing}`,
            onClick: () => {
              requiredIngredients.delete(ing);
              render();
            },
          }, `${ing} ×`)
        );

        const filterWorkbench = el("section", {
          className: "p3-ingredient-filter",
          "aria-label": "Ingredient filter workbench",
        },
        el("div", { className: "p3-filter-head" },
          el("div", null,
            el("h3", { className: "p3-subhead" }, "Ingredient Filter Workbench"),
            el("p", { className: "p3-muted-copy" },
              `Require key growth factors or serum components across ${allMedia.length} recorded culture media.`
            )
          ),
          requiredIngredients.size > 0
            ? el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => {
                requiredIngredients.clear();
                render();
              },
            }, "Clear requirements")
            : null
        ),
        el("div", { className: "p3-chip-row", role: "group", "aria-label": "Quick ingredient toggles" },
          ...quickChips.map((ing) => {
            const active = requiredIngredients.has(ing);
            return el("button", {
              type: "button",
              className: "p3-chip",
              "aria-pressed": String(active),
              onClick: () => {
                if (active) requiredIngredients.delete(ing);
                else requiredIngredients.add(ing);
                render();
              },
            }, ing);
          })
        ),
        el("div", { className: "p3-ing-select-row" },
          el("label", { htmlFor: ingSelectId, className: "p3-control-label" }, "Require any ingredient"),
          ingSelect
        ),
        activeCustomPills.length
          ? el("div", { className: "p3-active-reqs" },
            el("span", { className: "p3-control-label" }, "Active requirements:"),
            ...activeCustomPills
          )
          : null,
        el("div", { className: "p3-matching-media" },
          el("div", { className: "p3-matching-head" },
            el("strong", { className: "p3-num" },
              `Matching media (${matchingMedia.length} / ${allMedia.length})`
            )
          ),
          matchingMedia.length
            ? el("div", { className: "p3-match-strip" },
              ...matchingMedia.map((m) => {
                const meta = buildMediumMeta(m, mediaMatrix, mediaComposition);
                const isA = m === mediumA;
                const isB = m === mediumB;
                return el("div", {
                  className: `p3-match-card${isA || isB ? " is-selected" : ""}`,
                },
                el("div", { className: "p3-match-info" },
                  el("strong", null, m),
                  meta.fullName !== "—" ? el("span", { className: "p3-match-name" }, meta.fullName) : null,
                  el("span", { className: "p3-match-count p3-num" }, `${meta.presentCount} ing.`)
                ),
                el("div", { className: "p3-match-actions" },
                  el("button", {
                    type: "button",
                    className: `cme-btn ${isA ? "cme-btn-primary" : "cme-btn-secondary"} p3-mini-btn`,
                    "aria-label": `Load ${m} as Medium A`,
                    onClick: () => {
                      mediumA = m;
                      render();
                    },
                  }, isA ? "A ✓" : "Load A"),
                  el("button", {
                    type: "button",
                    className: `cme-btn ${isB ? "cme-btn-primary" : "cme-btn-secondary"} p3-mini-btn`,
                    "aria-label": `Load ${m} as Medium B`,
                    onClick: () => {
                      mediumB = m;
                      render();
                    },
                  }, isB ? "B ✓" : "Load B")
                ));
              })
            )
            : el("p", { className: "p3-empty-note" }, "No recorded medium contains all selected ingredients together.")
        ));

        const medAId = uid("medium-a");
        const medBId = uid("medium-b");
        const selectA = el("select", {
          id: medAId,
          value: mediumA,
          onChange: (ev) => {
            mediumA = ev.target.value;
            render();
          },
        }, ...allMedia.map((m) => el("option", { value: m, selected: m === mediumA }, m)));
        selectA.value = mediumA;

        const selectB = el("select", {
          id: medBId,
          value: mediumB,
          onChange: (ev) => {
            mediumB = ev.target.value;
            render();
          },
        },
        el("option", { value: "", selected: mediumB === "" }, "None (single recipe)"),
        ...allMedia.map((m) => el("option", { value: m, selected: m === mediumB }, m)));
        selectB.value = mediumB;

        const selectorBar = el("div", { className: "p3-toolbar p3-media-selectors" },
          el("div", { className: "p3-field" },
            el("label", { htmlFor: medAId }, "Medium A"),
            selectA
          ),
          el("div", { className: "p3-field" },
            el("label", { htmlFor: medBId }, "Medium B (compare)"),
            selectB
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            disabled: !mediumB || mediumA === mediumB,
            onClick: () => {
              if (!mediumB) return;
              const prevA = mediumA;
              mediumA = mediumB;
              mediumB = prevA;
              render();
            },
          }, "Swap A ↔ B")
        );

        const metaA = buildMediumMeta(mediumA, mediaMatrix, mediaComposition);
        const metaB = mediumB ? buildMediumMeta(mediumB, mediaMatrix, mediaComposition) : null;
        const metaGrid = el("div", { className: "p3-media-meta-grid" },
          renderMetaCard(metaA, "Medium A", el, badge),
          metaB ? renderMetaCard(metaB, "Medium B", el, badge) : null
        );

        let diffSection;
        if (mediumB) {
          const setA = getMatrixSet(mediaMatrix, mediaComposition, mediumA);
          const setB = getMatrixSet(mediaMatrix, mediaComposition, mediumB);
          const diff = computeDiff(setA, setB);

          diffSection = el("section", {
            className: "p3-diff-section",
            "aria-label": `Ingredient comparison between ${mediumA} and ${mediumB}`,
          },
          el("div", { className: "p3-diff-header" },
            el("h3", { className: "p3-subhead" }, `Ingredient Diff: ${mediumA} vs. ${mediumB}`),
            badge(
              `Jaccard overlap: ${formatNum(diff.jaccardPct, 1)}% (${diff.shared.length} / ${diff.unionCount})`,
              diff.jaccardPct >= 50 ? "verified" : "info"
            )
          ),
          el("div", { className: "p3-diff-grid" },
            renderDiffColumn("Shared (A ∩ B)", diff.shared, "shared", el),
            renderDiffColumn(`Only in ${mediumA}`, diff.onlyA, "only-a", el),
            renderDiffColumn(`Only in ${mediumB}`, diff.onlyB, "only-b", el)
          ));
        } else {
          diffSection = el("section", { className: "p3-diff-section" },
            el("div", { className: "p3-diff-grid is-single" },
              el("p", { className: "p3-muted-copy" }, "Select a Medium B above to compute shared and unique ingredients.")
            )
          );
        }

        const compA = mediaComposition.byMedium?.get(mediumA) || [];
        const compB = (mediumB && mediumB !== mediumA) ? (mediaComposition.byMedium?.get(mediumB) || []) : [];
        const combinedRows = [...compA, ...compB];

        const tablesSection = el("section", { className: "p3-recipe-tables" },
          el("div", { className: "p3-table-toolbar" },
            el("h3", { className: "p3-subhead" },
              mediumB && mediumB !== mediumA
                ? `SOP Composition Lines (${mediumA} & ${mediumB})`
                : `SOP Composition Lines (${mediumA})`
            ),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: !combinedRows.length,
              onClick: () => {
                const csv = buildRecipeCsv(combinedRows, ui);
                const slug = mediumB && mediumB !== mediumA ? `${mediumA}-vs-${mediumB}` : mediumA;
                ui.downloadText(`cme-media-recipe-${slug}.csv`, csv, "text/csv;charset=utf-8");
                statusMessage = `Exported ${combinedRows.length} recipe lines to CSV.`;
                render();
              },
            }, "Download Recipe CSV")
          ),
          statusMessage ? el("p", { className: "p3-status-msg", role: "status" }, statusMessage) : null,
          renderCompositionTable(compA, `${mediumA} reagent composition`, ui),
          compB.length
            ? el("div", { className: "p3-second-recipe" },
              el("h4", { className: "p3-subhead-sm" }, `${mediumB} (${metaB ? metaB.sop : ""})`),
              renderCompositionTable(compB, `${mediumB} reagent composition`, ui)
            )
            : null
        );

        return el("div", { className: "p3-recipe-workbench" },
          filterWorkbench,
          selectorBar,
          metaGrid,
          diffSection,
          tablesSection
        );
      }

      function render() {
        if (unmounted) return;
        const { ui, data, uid } = currentCtx;
        const { el, badge } = ui;
        const mediaMatrix = data?.mediaMatrix;
        const mediaComposition = data?.mediaComposition;

        if (!mediaMatrix || !mediaComposition) {
          root.replaceChildren(
            el("p", { className: "p3-empty-note" }, "Media matrix and composition data are unavailable.")
          );
          return;
        }

        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("div", { className: "p3-panel-kicker-row" },
              badge("24 Media · 87 Matrix Ingredients · 186 SOP Lines", "info")
            ),
            el("h2", { className: "p3-panel-title" }, "Media & Reagent Recommender"),
            el("p", { className: "p3-panel-subtitle" },
              "Filter media by required growth factors and diff two formulations side-by-side."
            )
          )
        );

        root.replaceChildren(header, renderRecipeCompare(mediaMatrix, mediaComposition, ui, uid));
      }

      render();

      return {
        update(nextCtx) {
          // Media recipes do not depend on the shared cancer or model selection.
          currentCtx = nextCtx;
        },
        unmount() {
          unmounted = true;
          container.replaceChildren();
        },
      };
    },
  });
})();
