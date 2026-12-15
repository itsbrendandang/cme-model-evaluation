(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p1 roster_shortlist feature.");
  }

  const REVIEW_PREFIX = "cme.p1.review.v1.";
  const REVIEW_STATUSES = ["Unreviewed", "Needs follow-up", "Reviewed"];

  function matchesDisease(modelDisease, selectedDisease, matchDiseaseFn) {
    if (!selectedDisease) return true;
    if (modelDisease === selectedDisease) return true;
    return typeof matchDiseaseFn === "function" && Boolean(matchDiseaseFn(modelDisease, selectedDisease));
  }

  function topDrugSignal(data, disease) {
    const rows = data?.screening?.rows || [];
    const row = rows.find((candidate) => candidate.cancerType === disease)
      || rows.find((candidate) => matchesDisease(candidate.cancerType, disease, data?.matchDisease));
    let top = null;
    for (const [drug, z] of Object.entries(row?.scores || {})) {
      if (Number.isFinite(z) && (!top || z < top.z)) top = { drug, z, cohort: row.cancerType };
    }
    return top;
  }

  const PAGE_SIZE = 10;
  const SORT_LABELS = {
    name: "model name",
    disease: "cancer type",
    mapped: "DepMap 26Q1 match",
    signal: "predicted drug score",
    repository: "repository listing",
  };

  function compareDefault(a, b) {
    const aListed = a.availability === "listed" ? 0 : 1;
    const bListed = b.availability === "listed" ? 0 : 1;
    if (aListed !== bListed) return aListed - bListed;
    const byName = String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true });
    if (byName !== 0) return byName;
    return String(a.id || "").localeCompare(String(b.id || ""));
  }

  // Default order: models with a checked repository listing first, then by name.
  function sortModels(models, sortKey, sortDir, signalFor) {
    const dir = sortDir === "desc" ? -1 : 1;
    const byText = (x, y) => String(x || "").localeCompare(String(y || ""), undefined, { numeric: true });
    return [...models].sort((a, b) => {
      let primary = 0;
      if (sortKey === "name") primary = dir * byText(a.name, b.name);
      else if (sortKey === "disease") primary = dir * byText(a.disease, b.disease);
      else if (sortKey === "mapped") primary = dir * ((a.mapped ? 0 : 1) - (b.mapped ? 0 : 1));
      else if (sortKey === "repository") {
        primary = dir * ((a.availability === "listed" ? 0 : 1) - (b.availability === "listed" ? 0 : 1));
      } else if (sortKey === "signal") {
        const za = signalFor(a)?.z;
        const zb = signalFor(b)?.z;
        const hasA = Number.isFinite(za);
        const hasB = Number.isFinite(zb);
        // Models without a prediction always sort last.
        if (hasA !== hasB) return hasA ? -1 : 1;
        if (hasA && hasB) primary = dir * (za - zb);
      }
      return primary || compareDefault(a, b);
    });
  }

  function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
  }

  // Re-rendering replaces the controls, so put keyboard focus back on the equivalent new control.
  function keepFocus(host, renderFn) {
    let key = null;
    try {
      const active = host.ownerDocument?.activeElement;
      if (active && active !== host && host.contains(active)) key = active.dataset?.focusKey || null;
    } catch {
      key = null;
    }
    renderFn();
    if (!key) return;
    try {
      const candidates = key.startsWith("page-") ? [key, key === "page-next" ? "page-prev" : "page-next"] : [key];
      for (const candidate of candidates) {
        const next = host.querySelector(`[data-focus-key="${candidate}"]`);
        if (next && !next.disabled && typeof next.focus === "function") {
          next.focus({ preventScroll: true });
          return;
        }
      }
    } catch {
      // Focus restoration is best effort.
    }
  }

  function loadReview(modelId) {
    const fallback = { status: "Unreviewed", note: "", updatedAt: null };
    if (!modelId) return fallback;
    try {
      if (typeof localStorage === "undefined") return fallback;
      const raw = localStorage.getItem(REVIEW_PREFIX + modelId);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return fallback;
      return {
        status: REVIEW_STATUSES.includes(parsed.status) ? parsed.status : "Unreviewed",
        note: typeof parsed.note === "string" ? parsed.note.slice(0, 2000) : "",
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      };
    } catch {
      return fallback;
    }
  }

  function saveReview(modelId, status, note) {
    if (!modelId) return null;
    const safeStatus = REVIEW_STATUSES.includes(status) ? status : "Unreviewed";
    const payload = {
      status: safeStatus,
      note: String(note || "").slice(0, 2000),
      updatedAt: new Date().toISOString(),
    };
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(REVIEW_PREFIX + modelId, JSON.stringify(payload));
      }
    } catch {
      // Ignore storage quota or private mode failures.
    }
    try {
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("cme:p1-review-updated", { detail: { modelId } }));
      }
    } catch {
      // CustomEvent dispatch unavailable.
    }
    return payload;
  }

  CME.registerFeature({
    id: "p1-roster-shortlist",
    prototype: "p1_audit_workbench",
    title: "PedDep 82-Model Roster & Evidence Inspector",
    slot: "primary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let searchQuery = "";
      let evidenceFilter = "all";
      let sortKey = "default";
      let sortDir = "asc";
      let page = 0;
      let lastSelectedDisease = (initialCtx.state.get().selectedDisease || "").trim();
      let lastInspectorSignature = "";

      const { el } = initialCtx.ui;

      const searchId = initialCtx.uid("roster-search");
      const diseaseId = initialCtx.uid("roster-disease");
      const evidenceId = initialCtx.uid("roster-evidence");
      const tableNoteId = initialCtx.uid("roster-note");

      const searchInput = el("input", {
        id: searchId,
        type: "search",
        className: "p1-search-input",
        placeholder: "Name, DepMap ID, cancer type or tissue",
        autocomplete: "off",
        onInput: (ev) => {
          searchQuery = ev.target.value || "";
          page = 0;
          renderDynamic();
        },
      });

      const diseaseSelect = el("select", {
        id: diseaseId,
        className: "p1-disease-select",
        onChange: (ev) => {
          page = 0;
          lastSelectedDisease = ev.target.value || "";
          currentCtx.state.set({ selectedDisease: ev.target.value });
        },
      });

      const evidenceSelect = el("select", {
        id: evidenceId,
        className: "p1-evidence-select",
        onChange: (ev) => {
          evidenceFilter = ev.target.value || "all";
          page = 0;
          renderDynamic();
        },
      });

      const filterBar = el("div", { className: "p1-filter-bar", role: "search", "aria-label": "Filter the model roster" },
        el("div", { className: "p1-filter-field p1-filter-search" },
          el("label", { htmlFor: searchId }, "Search models"),
          searchInput
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: diseaseId }, "Cancer type"),
          diseaseSelect
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: evidenceId }, "Show"),
          evidenceSelect
        )
      );

      const rosterPane = el("div", { className: "p1-roster-pane" });
      const inspectorPane = el("aside", {
        className: "p1-inspector",
        "aria-label": "Selected model details",
      });
      const layoutHost = el("div", { className: "p1-roster-layout" }, rosterPane, inspectorPane);

      container.replaceChildren(
        el("h2", null, "Model roster"),
        el("p", { className: "p1-section-intro" },
          "Tick a model to add it to your shortlist. Select a row to see its evidence below the table."),
        filterBar,
        layoutHost
      );

      const signalCache = new Map();
      function signalFor(model) {
        const key = model?.disease || "";
        if (!signalCache.has(key)) signalCache.set(key, topDrugSignal(currentCtx.data, key));
        return signalCache.get(key);
      }

      function matchesEvidence(m, shortlistSet) {
        if (evidenceFilter === "listed") return m.availability === "listed";
        if (evidenceFilter === "unchecked") return m.availability !== "listed";
        if (evidenceFilter === "mapped") return m.mapped === true;
        if (evidenceFilter === "unmapped") return m.mapped === false;
        if (evidenceFilter === "shortlist") return shortlistSet.has(m.id);
        return true;
      }

      function getFilteredState() {
        const ctx = currentCtx;
        const st = ctx.state.get();
        const selectedDisease = (st.selectedDisease || "").trim();
        const rawModels = Array.isArray(ctx.data?.audit?.models) ? ctx.data.audit.models : [];
        const sortedModels = sortModels(rawModels, sortKey, sortDir, signalFor);
        const matchDiseaseFn = ctx.data?.matchDisease;
        const shortlistSet = new Set(Array.isArray(st.shortlist) ? st.shortlist : []);
        const q = searchQuery.trim().toLowerCase();

        const diseaseModels = sortedModels.filter((m) => matchesDisease(m.disease, selectedDisease, matchDiseaseFn));
        const filtered = diseaseModels.filter((m) => {
          if (!matchesEvidence(m, shortlistSet)) return false;
          if (q) {
            const haystack = [m.name, m.id, m.disease, m.lineage].join(" ").toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        });

        return {
          st,
          selectedDisease,
          rawModels,
          sortedModels,
          diseaseModels,
          shortlistSet,
          filtered,
        };
      }

      function syncFilterControls(stateSnap) {
        const { el: makeEl } = currentCtx.ui;
        const { rawModels, diseaseModels, selectedDisease, shortlistSet } = stateSnap;
        const diseaseCounts = new Map();
        for (const m of rawModels) {
          if (m.disease) diseaseCounts.set(m.disease, (diseaseCounts.get(m.disease) || 0) + 1);
        }
        const modelDiseases = Array.from(diseaseCounts.keys()).sort((a, b) => a.localeCompare(b));

        const diseaseOptions = [
          makeEl("option", { value: "" }, `All cancer types (${rawModels.length})`),
          ...modelDiseases.map((d) => makeEl("option", { value: d }, `${d} (${diseaseCounts.get(d)})`)),
        ];
        if (selectedDisease && !diseaseCounts.has(selectedDisease)) {
          diseaseOptions.push(
            makeEl("option", { value: selectedDisease }, `${selectedDisease} (${diseaseModels.length})`)
          );
        }
        diseaseSelect.replaceChildren(...diseaseOptions);
        diseaseSelect.value = selectedDisease;

        const listedCount = diseaseModels.filter((m) => m.availability === "listed").length;
        const mappedCount = diseaseModels.filter((m) => m.mapped === true).length;
        const unmappedCount = diseaseModels.filter((m) => m.mapped === false).length;
        const shortlistedCount = diseaseModels.filter((m) => shortlistSet.has(m.id)).length;

        evidenceSelect.replaceChildren(
          makeEl("option", { value: "all" }, `All models (${diseaseModels.length})`),
          makeEl("option", { value: "shortlist" }, `On my shortlist (${shortlistedCount})`),
          makeEl("option", { value: "listed" }, `Repository listing checked (${listedCount})`),
          makeEl("option", { value: "unchecked" }, `Repository not checked yet (${diseaseModels.length - listedCount})`),
          makeEl("option", { value: "mapped" }, `Matched in DepMap 26Q1 (${mappedCount})`),
          makeEl("option", { value: "unmapped" }, `Only in archival 20Q1 (${unmappedCount})`)
        );
        evidenceSelect.value = evidenceFilter;
      }

      function setSort(key) {
        if (sortKey === key) {
          sortDir = sortDir === "asc" ? "desc" : "asc";
        } else {
          sortKey = key;
          sortDir = "asc";
        }
        page = 0;
        renderDynamic();
      }

      function renderRosterPane(stateSnap) {
        keepFocus(rosterPane, () => buildRosterPane(stateSnap));
      }

      function buildRosterPane(stateSnap) {
        const ctx = currentCtx;
        const { el: makeEl, badge } = ctx.ui;
        const { st, selectedDisease, rawModels, sortedModels, diseaseModels, shortlistSet, filtered } = stateSnap;
        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page >= totalPages) page = totalPages - 1;
        if (page < 0) page = 0;

        const startIdx = page * PAGE_SIZE;
        const pageRows = filtered.slice(startIdx, startIdx + PAGE_SIZE);

        const selectedModel = sortedModels.find((m) => m.id === st.selectedModelId)
          || filtered[0]
          || sortedModels[0]
          || null;
        const activeId = selectedModel ? selectedModel.id : "";

        const rangeLabel = filtered.length === 0
          ? "No models to show"
          : `Showing ${startIdx + 1}–${startIdx + pageRows.length} of ${plural(filtered.length, "model", "models")}`
            + (sortKey === "default" ? "" : ` · sorted by ${SORT_LABELS[sortKey]}`);

        const pagination = makeEl("div", { className: "p1-pagination" },
          makeEl("span", { className: "p1-pagination-summary", role: "status" }, rangeLabel),
          totalPages > 1 ? makeEl("div", { className: "p1-pagination-controls", role: "group", "aria-label": "Roster pages" },
            makeEl("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: page <= 0,
              dataset: { focusKey: "page-prev" },
              onClick: () => {
                if (page > 0) {
                  page -= 1;
                  renderRosterPane(getFilteredState());
                }
              },
            }, "Previous"),
            makeEl("span", { className: "p1-page-indicator" }, `Page ${page + 1} of ${totalPages}`),
            makeEl("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: page >= totalPages - 1,
              dataset: { focusKey: "page-next" },
              onClick: () => {
                if (page < totalPages - 1) {
                  page += 1;
                  renderRosterPane(getFilteredState());
                }
              },
            }, "Next")
          ) : null
        );

        if (filtered.length === 0) {
          const hasLocalFilters = Boolean(searchQuery.trim()) || evidenceFilter !== "all";
          const noneForDisease = diseaseModels.length === 0;
          const message = noneForDisease
            ? `None of the ${rawModels.length} PedDep 2021 models are labelled “${selectedDisease}”.`
            : "No models match this search and filter.";
          const emptyBox = makeEl("div", { className: "p1-empty-state" },
            makeEl("p", null, message),
            makeEl("div", { className: "p1-empty-actions" },
              hasLocalFilters && !noneForDisease ? makeEl("button", {
                type: "button",
                className: "cme-btn cme-btn-primary",
                onClick: () => {
                  searchQuery = "";
                  evidenceFilter = "all";
                  page = 0;
                  searchInput.value = "";
                  renderDynamic();
                  if (typeof searchInput.focus === "function") searchInput.focus();
                },
              }, "Clear search and filter") : null,
              selectedDisease ? makeEl("button", {
                type: "button",
                className: `cme-btn ${noneForDisease ? "cme-btn-primary" : "cme-btn-secondary"}`,
                onClick: () => {
                  page = 0;
                  lastSelectedDisease = "";
                  ctx.state.set({ selectedDisease: "" });
                },
              }, "Show all cancer types") : null
            )
          );
          rosterPane.replaceChildren(pagination, emptyBox);
          return;
        }

        const columns = [
          { label: "Shortlist", className: "p1-col-shortlist" },
          { label: "Model", sort: "name" },
          { label: "Cancer type", sort: "disease" },
          { label: "DepMap 26Q1", sort: "mapped" },
          { label: "Top predicted drug", sort: "signal", describedBy: tableNoteId },
          { label: "Repository", sort: "repository" },
        ];

        const thead = makeEl("thead", null,
          makeEl("tr", null, ...columns.map((col) => {
            if (!col.sort) return makeEl("th", { scope: "col", className: col.className || null }, col.label);
            const active = sortKey === col.sort;
            return makeEl("th", {
              scope: "col",
              "aria-sort": active ? (sortDir === "asc" ? "ascending" : "descending") : null,
            },
            makeEl("button", {
              type: "button",
              className: "p1-sort-btn",
              title: `Sort by ${SORT_LABELS[col.sort]}`,
              "aria-describedby": col.describedBy || null,
              dataset: { focusKey: `sort-${col.sort}`, active: active ? "true" : "false" },
              onClick: () => setSort(col.sort),
            },
            col.label,
            makeEl("span", { className: "p1-sort-icon", "aria-hidden": "true" },
              active ? (sortDir === "asc" ? "▲" : "▼") : "↕")));
          }))
        );

        const tbody = makeEl("tbody", null, ...pageRows.map((m) => {
          const isSelected = m.id === activeId;
          const isShortlisted = shortlistSet.has(m.id);
          const repoBadge = m.availability === "listed"
            ? badge(m.repository || "Listed", "verified")
            : badge("Not checked yet", "unknown");
          const mapBadge = m.mapped
            ? badge("Matched", "info")
            : badge("Archival 20Q1 only", "warning");
          const signal = signalFor(m);

          const shortlistCell = makeEl("td", { className: "p1-col-shortlist" },
            makeEl("input", {
              type: "checkbox",
              checked: isShortlisted,
              "aria-label": `Shortlist ${m.name}`,
              dataset: { focusKey: `check-${m.id}` },
              onChange: () => ctx.state.toggleShortlist(m.id),
            })
          );

          const modelBtn = makeEl("button", {
            type: "button",
            className: "p1-model-select-btn",
            "aria-pressed": String(isSelected),
            title: `Show details for ${m.name}`,
            dataset: { focusKey: `model-${m.id}` },
            onClick: () => ctx.state.set({ selectedModelId: m.id }),
          },
          makeEl("span", { className: "p1-model-name" }, m.name),
          makeEl("code", { className: "p1-model-id" }, m.id));

          const cells = [
            shortlistCell,
            makeEl("td", null, modelBtn),
            makeEl("td", null,
              makeEl("div", { className: "p1-disease-cell" }, m.disease || "Not recorded"),
              makeEl("div", { className: "p1-lineage-sub" }, m.lineage)
            ),
            makeEl("td", null, mapBadge),
            makeEl("td", null, signal
              ? makeEl("span", { title: `Predicted for the ${signal.cohort} cancer type (GDSC2 v8.5), not measured on ${m.name}` },
                signal.drug,
                makeEl("span", { className: "p1-signal-z" }, `z = ${ctx.ui.formatNum(signal.z, 2)}`)
              )
              : makeEl("span", {
                className: "p1-lineage-sub",
                title: "No matching cancer type in the bundled drug-screening table",
              }, "No prediction")),
            makeEl("td", null, repoBadge),
          ];

          return makeEl("tr", {
            className: isSelected ? "is-selected" : "",
            dataset: { modelId: m.id },
            onClick: (ev) => {
              // Clicking anywhere on the row selects it; controls inside the row keep their own behavior.
              const interactive = typeof ev.target?.closest === "function"
                && ev.target.closest("input, button, a, label");
              if (!interactive && !isSelected) ctx.state.set({ selectedModelId: m.id });
            },
          }, ...cells);
        }));

        const drugCount = ctx.data?.screening?.drugs?.length || 0;
        const tableWrap = makeEl("div", {
          className: "p1-table-wrap",
          role: "region",
          tabindex: "0",
          "aria-label": "PedDep 2021 model roster, scrollable",
        },
        makeEl("table", { className: "p1-roster-table" },
          makeEl("caption", { className: "p1-visually-hidden" }, "PedDep 2021 model roster"),
          thead, tbody)
        );

        rosterPane.replaceChildren(pagination, tableWrap,
          makeEl("p", { className: "p1-scroll-hint" }, "Scroll the table sideways to see all columns."),
          makeEl("p", { className: "p1-screening-note", id: tableNoteId },
          `Top predicted drug: the lowest predicted z-score among the ${drugCount} drugs in the bundled GDSC2 v8.5 table, for the model’s cancer type. A lower z means greater predicted sensitivity. It is a prediction for the cancer type, not a measurement on the model; “No prediction” means that table has no matching cancer type.`
        ));
      }

      function renderInspectorPane(stateSnap, forceRebuild = false) {
        const ctx = currentCtx;
        const { el: makeEl, badge, link } = ctx.ui;
        const { st, sortedModels, filtered, shortlistSet } = stateSnap;
        const sources = ctx.data?.audit?.sources || {};
        const activeModel = sortedModels.find((m) => m.id === st.selectedModelId)
          || filtered[0]
          || sortedModels[0]
          || null;

        if (!activeModel) {
          lastInspectorSignature = "";
          inspectorPane.replaceChildren(makeEl("p", null, "No PedDep model available to inspect."));
          return;
        }

        const isShortlisted = shortlistSet.has(activeModel.id);
        const sig = `${activeModel.id}|${isShortlisted}`;
        if (!forceRebuild && sig === lastInspectorSignature) {
          return;
        }
        lastInspectorSignature = sig;

        const review = loadReview(activeModel.id);
        const statusSelectId = ctx.uid("review-status");
        const noteInputId = ctx.uid("review-note");
        const savedStamp = (iso) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

        const feedbackEl = makeEl("p", {
          className: "p1-review-feedback",
          role: "status",
        }, review.updatedAt ? `Last saved ${savedStamp(review.updatedAt)}.` : "Nothing saved yet.");

        const statusSelect = makeEl("select", {
          id: statusSelectId,
          dataset: { focusKey: "review-status" },
        }, ...REVIEW_STATUSES.map((s) =>
          makeEl("option", { value: s, selected: s === review.status }, s)
        ));
        statusSelect.value = review.status;

        const noteTextarea = makeEl("textarea", {
          id: noteInputId,
          maxLength: 2000,
          rows: 3,
          placeholder: "For example: stock check, growth confirmation, or a screening note",
          dataset: { focusKey: "review-note" },
        });
        noteTextarea.value = review.note;

        const persistLocalReview = (explicit) => {
          const saved = saveReview(activeModel.id, statusSelect.value, noteTextarea.value);
          if (saved) {
            feedbackEl.textContent = explicit
              ? `Saved ${savedStamp(saved.updatedAt)}.`
              : `Saved automatically ${savedStamp(saved.updatedAt)}.`;
          }
        };

        statusSelect.addEventListener("change", () => persistLocalReview(true));
        noteTextarea.addEventListener("input", () => persistLocalReview(false));

        const reviewForm = makeEl("form", {
          className: "p1-review-box",
          onSubmit: (ev) => {
            ev.preventDefault();
            persistLocalReview(true);
          },
        },
        makeEl("div", { className: "p1-review-head" },
          makeEl("h4", null, `Your review of ${activeModel.name}`),
          makeEl("p", { className: "p1-inspector-sub" }, "Kept in this browser only. Included in exports from this page.")
        ),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: statusSelectId }, "Review status"),
          statusSelect
        ),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: noteInputId }, "Notes (up to 2,000 characters)"),
          noteTextarea
        ),
        makeEl("div", { className: "p1-review-actions" },
          makeEl("button", {
            type: "submit",
            className: "cme-btn cme-btn-secondary",
            dataset: { focusKey: "review-save" },
          }, "Save review"),
          feedbackEl
        ));

        const cellosaurusNode = activeModel.id === "ACH-000424"
          ? link("Cellosaurus CVCL_2213", sources.identity?.url || "https://www.cellosaurus.org/CVCL_2213")
          : link(
            `Search Cellosaurus for ${activeModel.id}`,
            `https://www.cellosaurus.org/search?input=${encodeURIComponent(activeModel.id)}`
          );

        const repoNode = activeModel.availability === "listed"
          ? makeEl("span", { className: "p1-dl-inline" },
            badge("Listed", "verified"),
            " ",
            activeModel.repositoryUrl
              ? link(activeModel.repository || "Repository listing", activeModel.repositoryUrl)
              : (activeModel.repository || ""),
            activeModel.repositoryChecked ? ` · checked ${activeModel.repositoryChecked}.` : ".",
            " Stock and delivery time are not confirmed."
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Not checked yet", "unknown"),
            " No repository catalog has been checked for this model."
          );

        const embeddingLink = sources.embedding?.url ? link("26Q1 model table", sources.embedding.url) : null;
        const mappingNode = activeModel.mapped
          ? makeEl("span", { className: "p1-dl-inline" },
            badge("Matched", "info"),
            ` Annotations from release ${activeModel.annotationRelease || "26Q1"}. `,
            embeddingLink
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Not in 26Q1", "warning"),
            ` Found only in the archival ${activeModel.annotationRelease || "20Q1"} annotations. `,
            embeddingLink
          );

        const inspectorHead = makeEl("div", { className: "p1-inspector-head" },
          makeEl("div", null,
            makeEl("p", { className: "p1-eyebrow" }, "Selected model"),
            makeEl("h3", null, activeModel.name),
            makeEl("p", { className: "p1-inspector-sub" },
              makeEl("code", null, activeModel.id),
              ` · ${activeModel.disease || "Cancer type not recorded"} · ${activeModel.lineage || "Tissue not recorded"}`
            )
          ),
          makeEl("button", {
            type: "button",
            className: `cme-btn ${isShortlisted ? "cme-btn-secondary" : "cme-btn-primary"}`,
            dataset: { focusKey: "inspector-shortlist" },
            onClick: () => ctx.state.toggleShortlist(activeModel.id),
          }, isShortlisted ? "✓ On shortlist · Remove" : "Add to shortlist")
        );

        const signal = signalFor(activeModel);
        const evidenceDl = makeEl("dl", { className: "p1-evidence-dl" },
          makeEl("dt", null, "CRISPR screen"),
          makeEl("dd", null,
            activeModel.screening === "measured"
              ? badge("Measured", "verified")
              : badge(String(activeModel.screening || "Unknown"), "unknown"),
            " ",
            link("Dharia et al. 2021 (PMC8049517)", activeModel.studyUrl || sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/")
          ),
          makeEl("dt", null, "DepMap 26Q1"),
          makeEl("dd", null, mappingNode),
          makeEl("dt", null, "Repository listing"),
          makeEl("dd", null, repoNode),
          makeEl("dt", null, "Cell line identity"),
          makeEl("dd", null, cellosaurusNode),
          makeEl("dt", null, "Top predicted drug"),
          makeEl("dd", null, signal
            ? `${signal.drug} (z = ${ctx.ui.formatNum(signal.z, 2)}). Predicted for the ${signal.cohort} cancer type (GDSC2 v8.5), not measured on this model.`
            : "No prediction: the bundled drug-screening table has no matching cancer type."),
          makeEl("dt", null, "Growth outcome"),
          makeEl("dd", null,
            badge("Not recorded", "unknown"),
            " The separate catalog’s culture outcomes are totals and are not linked to individual PedDep models."
          )
        );

        keepFocus(inspectorPane, () => inspectorPane.replaceChildren(inspectorHead, evidenceDl, reviewForm));
      }

      function renderDynamic(forceInspector = false, revealSelected = false) {
        const snap = getFilteredState();
        if (revealSelected) {
          // When another control selects a model, turn to the roster page that contains it.
          const idx = snap.filtered.findIndex((m) => m.id === snap.st.selectedModelId);
          if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);
        }
        syncFilterControls(snap);
        renderRosterPane(snap);
        renderInspectorPane(snap, forceInspector);
      }

      renderDynamic(true, true);

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          const nextSelectedDisease = (nextCtx.state.get().selectedDisease || "").trim();
          if (nextSelectedDisease !== lastSelectedDisease) {
            lastSelectedDisease = nextSelectedDisease;
            page = 0;
          }
          renderDynamic(false, Boolean(nextCtx.changed?.includes("selectedModelId")));
        },
        unmount() {
          lastInspectorSignature = "";
          container.replaceChildren();
        },
      };
    },
  });
})();
