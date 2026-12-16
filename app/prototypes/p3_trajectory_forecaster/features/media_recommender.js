(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p3_trajectory_forecaster/features/media_recommender.js.");
  }

  const FEATURE_ID = "p3-media-recommender";
  const PROTOTYPE_ID = "p3_trajectory_forecaster";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const QUICK_INGREDIENTS = [
    "Y-27632 (ROCK inhibitor)",
    "R-spondin 1 CM",
    "Noggin",
    "FBS",
    "B-27",
    "EGF",
    "A83-01",
    "Wnt3A CM",
  ];

  function displayCell(value) {
    const str = String(value ?? "").trim();
    return str || "—";
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // SOP sheets record dates as month/day/year.
  function formatSopDate(value) {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value ?? "").trim());
    if (!match || !MONTHS[Number(match[1]) - 1]) return String(value ?? "").trim();
    return `${MONTHS[Number(match[1]) - 1]} ${Number(match[2])}, ${match[3]}`;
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
      fullName: String(first.fullName ?? "").trim(),
      sop: String(first.sop ?? "").trim(),
      version: String(first.version ?? "").trim(),
      date: formatSopDate(first.date),
      presentCount: matrixSet.size,
      compCount: compRows.length,
    };
  }

  const mediumTitle = (meta) => (meta.fullName ? `${meta.medium} — ${meta.fullName}` : meta.medium);

  function sopLine(meta) {
    const parts = [];
    if (meta.sop) parts.push(`SOP ${meta.sop}`);
    if (meta.version) parts.push(`version ${meta.version}`);
    if (meta.date) parts.push(meta.date);
    return parts.join(" · ");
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
    const sharedPct = unionCount > 0 ? (shared.length / unionCount) * 100 : 0;
    return { shared, onlyA, onlyB, unionCount, sharedPct };
  }

  function buildRecipeCsv(rows, ui) {
    const headers = [
      "Medium",
      "Medium full name",
      "SOP",
      "SOP version",
      "SOP date",
      "Reagent",
      "Reagent as written in SOP",
      "Type",
      "Final concentration",
      "Manufacturer",
      "Catalog number",
    ];
    const lines = [headers.map((h) => ui.escapeCsvCell(h)).join(",")];
    for (const r of rows) {
      lines.push([
        r.medium,
        r.fullName || "",
        r.sop || "",
        r.version || "",
        r.date || "",
        r.reagent,
        r.reagentRaw || "",
        r.type || "",
        r.concentration || "",
        r.manufacturer || "",
        r.catalogNo || "",
      ].map((v) => ui.escapeCsvCell(v)).join(","));
    }
    return lines.join("\n");
  }

  const fileSlug = (name) => String(name).replaceAll("+", "plus").replace(/[^A-Za-z0-9._-]+/g, "-");

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Growth media recipes",
    slot: "secondary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let unmounted = false;

      const mediaListInit = Array.isArray(initialCtx.data?.mediaMatrix?.media)
        ? initialCtx.data.mediaMatrix.media
        : [];

      let mediumA = mediaListInit.includes("OPAC") ? "OPAC" : (mediaListInit[0] || "");
      let mediumB = mediaListInit.includes("M26+") && mediumA !== "M26+" ? "M26+" : "";
      const requiredIngredients = new Set();

      let statusMessage = "";

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-media-panel",
        "aria-label": "Growth media recipes: find by ingredient and compare",
      });
      container.replaceChildren(root);

      // A and B always hold different media: choosing the other slot's medium swaps the two.
      function setMedium(slot, name) {
        if (slot === "A") {
          if (!name) return;
          if (name === mediumB) mediumB = mediumA;
          mediumA = name;
        } else {
          if (name && name === mediumA) {
            if (!mediumB) return;
            mediumA = mediumB;
          }
          mediumB = name;
        }
        statusMessage = "";
      }

      function toggleIngredient(ing) {
        if (!requiredIngredients.delete(ing)) requiredIngredients.add(ing);
        statusMessage = "";
      }

      function renderMetaCard(meta, slot, el) {
        return el("article", { className: "p3-meta-card p3-media-meta-card", dataset: { slot } },
          el("div", { className: "p3-media-meta-head" },
            el("span", { className: "p3-slot-tag", dataset: { slot } }, `Medium ${slot}`),
            el("strong", { className: "p3-media-code" }, meta.medium)
          ),
          el("p", { className: "p3-media-fullname" }, meta.fullName || "No full name recorded in the lab recipe sheet (SOP)"),
          el("p", { className: "p3-media-meta-stats p3-num" },
            [
              plural(meta.presentCount, "ingredient", "ingredients"),
              meta.compCount !== meta.presentCount ? plural(meta.compCount, "recipe line", "recipe lines") : "",
              sopLine(meta),
            ].filter(Boolean).join(" · ")
          )
        );
      }

      function renderDiffColumn(title, items, bucketKey, el) {
        return el("section", { className: "p3-diff-bucket p3-diff-col", dataset: { bucket: bucketKey } },
          el("div", { className: "p3-diff-col-head" },
            el("h4", { className: "p3-diff-title" }, title),
            el("span", { className: "p3-diff-count p3-num", "aria-label": plural(items.length, "ingredient", "ingredients") },
              String(items.length))
          ),
          items.length
            ? el("ul", { className: "p3-pill-list" },
              ...items.map((ing) => el("li", { className: "p3-pill" }, ing))
            )
            : el("p", { className: "p3-muted" }, "None")
        );
      }

      function renderRecipeTable(meta, slot, rows, ui) {
        const { el } = ui;
        const label = `${meta.medium} recipe`;
        return el("div", { className: "p3-recipe-block" },
          el("div", { className: "p3-recipe-head" },
            slot ? el("span", { className: "p3-slot-tag", dataset: { slot } }, `Medium ${slot}`) : null,
            el("h4", { className: "p3-subhead-sm" }, mediumTitle(meta)),
            el("span", { className: "p3-recipe-meta p3-num" },
              [sopLine(meta), plural(rows.length, "line", "lines")].filter(Boolean).join(" · "))
          ),
          el("div", { className: "p3-table-wrap", tabindex: "0", role: "region", "aria-label": `${label}, scrollable table` },
            el("table", { className: "p3-table", "aria-label": label },
              el("thead", null,
                el("tr", null,
                  el("th", { scope: "col", title: "Reagent: an ingredient" }, "Reagent (ingredient)"),
                  el("th", { scope: "col" }, "Type"),
                  el("th", { scope: "col" }, "Final concentration"),
                  el("th", { scope: "col" }, "Manufacturer"),
                  el("th", { scope: "col" }, "Catalog no.")
                )
              ),
              el("tbody", null,
                ...(rows.length
                  ? rows.map((r) =>
                    el("tr", null,
                      el("th", { scope: "row" }, displayCell(r.reagent)),
                      el("td", null, displayCell(r.type)),
                      el("td", { className: "p3-num" }, displayCell(r.concentration)),
                      el("td", null, displayCell(r.manufacturer)),
                      el("td", { className: "p3-code-cell" }, displayCell(r.catalogNo))
                    )
                  )
                  : [el("tr", null, el("td", { colSpan: 5 }, "No recipe lines are recorded for this growth medium."))])
              )
            )
          )
        );
      }

      function renderWorkbench(mediaMatrix, mediaComposition, ui, uid) {
        const { el, formatNum } = ui;
        const allMedia = Array.isArray(mediaMatrix.media) ? mediaMatrix.media : [];
        const allIngredients = Array.isArray(mediaMatrix.ingredients) ? mediaMatrix.ingredients : [];
        const metaByMedium = new Map(allMedia.map((m) => [m, buildMediumMeta(m, mediaMatrix, mediaComposition)]));

        if (!allMedia.includes(mediumA)) {
          mediumA = allMedia.includes("OPAC") ? "OPAC" : (allMedia[0] || "");
        }
        if (mediumB && (!allMedia.includes(mediumB) || mediumB === mediumA)) {
          mediumB = "";
        }

        const rerender = () => render();

        // ---- Find media by ingredient ------------------------------------------------------
        const quickChips = QUICK_INGREDIENTS.filter((ing) => allIngredients.includes(ing));
        const extraChips = Array.from(requiredIngredients).filter((ing) => !quickChips.includes(ing));
        const chipFor = (ing) => {
          const active = requiredIngredients.has(ing);
          return el("button", {
            type: "button",
            className: "p3-chip",
            "aria-pressed": String(active),
            dataset: { fk: `ing-${allIngredients.indexOf(ing)}` },
            onClick: () => {
              toggleIngredient(ing);
              rerender();
            },
          }, ing);
        };

        const ingSelectId = uid("add-ingredient");
        const ingSelect = el("select", {
          id: ingSelectId,
          dataset: { fk: "ing-select" },
          onChange: (ev) => {
            const val = ev.target.value;
            if (val) {
              requiredIngredients.add(val);
              statusMessage = "";
              rerender();
            }
          },
        },
        el("option", { value: "" }, `Pick from all ${allIngredients.length} ingredient names…`),
        ...allIngredients.slice().sort((a, b) => a.localeCompare(b)).map((ing) =>
          el("option", {
            value: ing,
            disabled: requiredIngredients.has(ing),
          }, requiredIngredients.has(ing) ? `${ing} (selected)` : ing)
        ));
        ingSelect.value = "";

        const matchingMedia = allMedia.filter((m) => {
          const set = getMatrixSet(mediaMatrix, mediaComposition, m);
          for (const req of requiredIngredients) {
            if (!set.has(req)) return false;
          }
          return true;
        });

        const requiredList = Array.from(requiredIngredients);
        const matchSummary = requiredList.length
          ? `${matchingMedia.length} of ${plural(allMedia.length, "growth medium", "growth media")} ${matchingMedia.length === 1 ? "contains" : "contain"} ${requiredList.join(" + ")}`
          : `All ${allMedia.length} growth media (no ingredient picked)`;

        const matchCards = matchingMedia.map((m) => {
          const idx = allMedia.indexOf(m);
          const meta = metaByMedium.get(m);
          const isA = m === mediumA;
          const isB = m === mediumB;
          return el("li", {
            className: `p3-match-card${isA || isB ? " is-selected" : ""}`,
            dataset: { slot: isA ? "A" : isB ? "B" : undefined },
          },
          el("div", { className: "p3-match-info" },
            el("strong", { className: "p3-match-code" }, m),
            el("span", { className: "p3-match-count p3-num" }, plural(meta.presentCount, "ingredient", "ingredients")),
            el("span", { className: "p3-match-name", title: meta.fullName || null }, meta.fullName || "No full name recorded")
          ),
          el("div", { className: "p3-match-actions" },
            el("button", {
              type: "button",
              className: "p3-slot-btn",
              "aria-pressed": String(isA),
              "aria-label": isA ? `${m} is medium A` : `Compare ${m} as medium A`,
              dataset: { fk: `set-a-${idx}`, slot: "A" },
              onClick: () => {
                if (isA) return;
                setMedium("A", m);
                rerender();
              },
            }, isA ? "✓ A" : "Set as A"),
            el("button", {
              type: "button",
              className: "p3-slot-btn",
              "aria-pressed": String(isB),
              "aria-label": isB ? `${m} is medium B. Press to remove it from the comparison` : `Compare ${m} as medium B`,
              dataset: { fk: `set-b-${idx}`, slot: "B" },
              disabled: isA && !mediumB,
              onClick: () => {
                setMedium("B", isB ? "" : m);
                rerender();
              },
            }, isB ? "✓ B" : "Set as B")
          ));
        });

        const filterSection = el("section", {
          className: "p3-ingredient-filter",
          "aria-label": "Find media by ingredient",
        },
        el("div", { className: "p3-filter-head" },
          el("div", null,
            el("h3", { className: "p3-subhead" }, "Find growth media by ingredient"),
            el("p", { className: "p3-muted-copy" },
              "Growth media are the nutrient liquids cells are grown in. Pick one or more ingredients, and the list keeps only the media whose recipe has all of them."
            )
          ),
          requiredIngredients.size > 0
            ? el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { fk: "clear" },
              onClick: () => {
                requiredIngredients.clear();
                statusMessage = "";
                rerender();
                root.querySelector('[data-fk="ing-select"]')?.focus?.();
              },
            }, "Clear my picks")
            : null
        ),
        el("div", { className: "p3-chip-row", role: "group", "aria-label": "Ingredients that must be in the recipe" },
          ...quickChips.map(chipFor),
          ...extraChips.map(chipFor)
        ),
        el("div", { className: "p3-ing-select-row" },
          el("label", { htmlFor: ingSelectId, className: "p3-control-label" }, "Add another ingredient"),
          ingSelect
        ),
        el("div", { className: "p3-matching-media" },
          el("p", { className: "p3-matching-head p3-num", role: "status" }, matchSummary),
          matchCards.length
            ? el("ul", { className: "p3-match-strip" }, ...matchCards)
            : el("p", { className: "p3-empty-note" },
              "No growth medium has all the ingredients you picked. Remove one to see more."),
          el("p", { className: "p3-muted-copy" },
            "Ingredients are matched by the exact name written in each lab recipe (SOP), so one ingredient written under two names (for example “Glutamax” and “GlutaMAX™ Supplement”) counts as two different ingredients."
          )
        ));

        // ---- Compare two recipes ------------------------------------------------------------
        const medAId = uid("medium-a");
        const medBId = uid("medium-b");
        const optionLabel = (m) => mediumTitle(metaByMedium.get(m));
        const selectA = el("select", {
          id: medAId,
          dataset: { fk: "medium-a" },
          onChange: (ev) => {
            setMedium("A", ev.target.value);
            rerender();
          },
        }, ...allMedia.map((m) => el("option", { value: m, selected: m === mediumA },
          m === mediumB ? `${optionLabel(m)} (now medium B — choosing it swaps A and B)` : optionLabel(m))));
        selectA.value = mediumA;

        const selectB = el("select", {
          id: medBId,
          dataset: { fk: "medium-b" },
          onChange: (ev) => {
            setMedium("B", ev.target.value);
            rerender();
          },
        },
        el("option", { value: "", selected: mediumB === "" }, "None — show one recipe only"),
        ...allMedia.filter((m) => m !== mediumA || mediumB).map((m) => el("option", { value: m, selected: m === mediumB },
          m === mediumA ? `${optionLabel(m)} (now medium A — choosing it swaps A and B)` : optionLabel(m))));
        selectB.value = mediumB;

        const selectorBar = el("div", { className: "p3-toolbar p3-media-selectors" },
          el("div", { className: "p3-field" },
            el("label", { htmlFor: medAId }, el("span", { className: "p3-slot-tag", dataset: { slot: "A" } }, "Medium A")),
            selectA
          ),
          el("div", { className: "p3-field" },
            el("label", { htmlFor: medBId },
              el("span", { className: "p3-slot-tag", dataset: { slot: "B" } }, "Medium B"), " to compare with"),
            selectB
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            dataset: { fk: "swap" },
            disabled: !mediumB,
            title: mediumB ? null : "Choose a medium B first",
            onClick: () => {
              if (!mediumB) return;
              setMedium("A", mediumB);
              rerender();
            },
          }, "Swap A and B")
        );

        const metaA = metaByMedium.get(mediumA) || buildMediumMeta(mediumA, mediaMatrix, mediaComposition);
        const metaB = mediumB ? metaByMedium.get(mediumB) : null;
        const metaGrid = el("div", { className: `p3-media-meta-grid${metaB ? "" : " is-single"}` },
          renderMetaCard(metaA, "A", el),
          metaB ? renderMetaCard(metaB, "B", el) : null
        );

        let diffSection;
        if (metaB) {
          const setA = getMatrixSet(mediaMatrix, mediaComposition, mediumA);
          const setB = getMatrixSet(mediaMatrix, mediaComposition, mediumB);
          const diff = computeDiff(setA, setB);

          diffSection = el("section", {
            className: "p3-diff-section",
            "aria-label": `Ingredient comparison between ${mediumA} and ${mediumB}`,
          },
          el("div", { className: "p3-diff-header" },
            el("h3", { className: "p3-subhead" }, `Ingredients: ${mediumA} vs. ${mediumB}`),
            el("p", {
              className: "p3-diff-summary p3-num",
              title: "Shared ingredients divided by all different ingredients across the two recipes (technical name: Jaccard overlap). Higher means more alike.",
            },
            el("strong", null, `${diff.shared.length} of ${diff.unionCount}`),
            ` ingredients appear in both recipes (${formatNum(diff.sharedPct, 0)}% of all ingredients named in either one)`)
          ),
          el("div", { className: "p3-diff-grid" },
            renderDiffColumn("In both", diff.shared, "shared", el),
            renderDiffColumn(`Only in ${mediumA}`, diff.onlyA, "only-a", el),
            renderDiffColumn(`Only in ${mediumB}`, diff.onlyB, "only-b", el)
          ));
        } else {
          diffSection = el("section", { className: "p3-diff-section" },
            el("p", { className: "p3-empty-note" },
              "Pick a medium B above (or press “Set as B” on a medium) to see which ingredients the two recipes share and which differ.")
          );
        }

        const compA = mediaComposition.byMedium?.get(mediumA) || [];
        const compB = metaB ? (mediaComposition.byMedium?.get(mediumB) || []) : [];
        const combinedRows = [...compA, ...compB];

        const tablesSection = el("section", { className: "p3-recipe-tables", "aria-label": "Full recipes" },
          el("div", { className: "p3-table-toolbar" },
            el("div", null,
              el("h3", { className: "p3-subhead" }, metaB ? "Full recipes" : "Full recipe"),
              el("p", { className: "p3-muted-copy" }, "Each line is one ingredient (reagent) as listed in the growth medium’s written lab recipe (SOP sheet).")
            ),
            el("div", { className: "p3-head-actions" },
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                dataset: { fk: "download" },
                disabled: !combinedRows.length,
                onClick: () => {
                  const csv = buildRecipeCsv(combinedRows, ui);
                  const slug = metaB ? `${fileSlug(mediumA)}-vs-${fileSlug(mediumB)}` : fileSlug(mediumA);
                  const ok = ui.downloadText(`cme-media-recipe-${slug}.csv`, csv, "text/csv;charset=utf-8");
                  statusMessage = ok === false
                    ? "This browser could not start the download."
                    : `Downloaded ${plural(combinedRows.length, "recipe line", "recipe lines")} for ${metaB ? `${mediumA} and ${mediumB}` : mediumA}.`;
                  rerender();
                },
              }, `Download ${metaB ? "both recipes" : "recipe"} (CSV)`),
              statusMessage ? el("p", { className: "p3-inline-status", role: "status" }, statusMessage) : null
            )
          ),
          renderRecipeTable(metaA, metaB ? "A" : "", compA, ui),
          metaB ? renderRecipeTable(metaB, "B", compB, ui) : null
        );

        const compareSection = el("section", { className: "p3-compare-section", "aria-label": "Compare two recipes" },
          el("div", null,
            el("h3", { className: "p3-subhead" }, "Compare two recipes"),
            el("p", { className: "p3-muted-copy" },
              "See how two growth media differ. Pick medium A and medium B here, or use the “Set as A / B” buttons above.")
          ),
          selectorBar,
          metaGrid,
          diffSection
        );

        return el("div", { className: "p3-recipe-workbench" },
          filterSection,
          compareSection,
          tablesSection
        );
      }

      function render() {
        if (unmounted) return;
        const { ui, data, uid } = currentCtx;
        const { el } = ui;
        const mediaMatrix = data?.mediaMatrix;
        const mediaComposition = data?.mediaComposition;

        if (!mediaMatrix || !mediaComposition) {
          root.replaceChildren(
            el("p", { className: "p3-empty-note" }, "The growth media recipe data could not be loaded.")
          );
          return;
        }

        const activeBefore = root.ownerDocument?.activeElement;
        const focusKey = activeBefore && root.contains(activeBefore) ? activeBefore.getAttribute("data-fk") : null;

        const mediaCount = Array.isArray(mediaMatrix.media) ? mediaMatrix.media.length : 0;
        const ingredientCount = Array.isArray(mediaMatrix.ingredients) ? mediaMatrix.ingredients.length : 0;
        const lineCount = Array.isArray(mediaComposition.rows) ? mediaComposition.rows.length : 0;

        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("h2", { className: "p3-panel-title" }, "Growth media recipes"),
            el("p", { className: "p3-panel-subtitle" },
              "Growth media are the nutrient liquids that cells are grown in. Each has a written lab recipe (an SOP). Find the media that contain the ingredients you care about, then compare two recipes side by side. This helps researchers see how labs feed their cells."
            ),
            el("div", { className: "p3-panel-kicker-row" },
              el("span", { className: "p3-snapshot-tag p3-num" },
                `${plural(mediaCount, "growth medium", "growth media")} · ${ingredientCount} ingredient names · ${lineCount} recipe lines from lab recipe sheets (SOPs)`)
            )
          )
        );

        root.replaceChildren(header, renderWorkbench(mediaMatrix, mediaComposition, ui, uid));
        if (focusKey) {
          const target = root.querySelector(`[data-fk="${focusKey}"]`);
          if (target && !target.disabled) target.focus?.();
          else if (focusKey.startsWith("set-b-")) root.querySelector(`[data-fk="${focusKey.replace("set-b-", "set-a-")}"]`)?.focus?.();
        }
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
