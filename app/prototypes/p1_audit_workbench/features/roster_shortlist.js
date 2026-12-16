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
    mapped: "match in DepMap early-2026 release",
    signal: "computer-estimated drug effect (z-score)",
    repository: "cell bank catalog listing",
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
    title: "2021 PedDep cell line list and evidence",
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
        placeholder: "Cell line name, DepMap catalogue number, cancer type or tissue",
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

      const filterBar = el("div", { className: "p1-filter-bar", role: "search", "aria-label": "Search and filter the cell line list" },
        el("div", { className: "p1-filter-field p1-filter-search" },
        el("label", { htmlFor: searchId }, "Search cell lines"),
          searchInput
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: diseaseId }, "Cancer type"),
          diseaseSelect
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: evidenceId }, "Filter by"),
          evidenceSelect
        )
      );

      const rosterPane = el("div", { className: "p1-roster-pane" });
      const inspectorPane = el("aside", {
        className: "p1-inspector",
        "aria-label": "Selected cell line details",
      });
      const layoutHost = el("div", { className: "p1-roster-layout" }, rosterPane, inspectorPane);

      container.replaceChildren(
        el("h2", null, "List of cell lines"),
        el("p", { className: "p1-section-intro" },
          "Search the 82 childhood cancer cell lines from the 2021 PedDep study. Add a line to your shortlist, or select it to see what researchers have checked before a lab uses it."),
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
          makeEl("option", { value: "" }, `All cancer types (${rawModels.length} cell lines)`),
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
          makeEl("option", { value: "all" }, `All cell lines (${diseaseModels.length})`),
          makeEl("option", { value: "shortlist" }, `On my shortlist (${shortlistedCount})`),
          makeEl("option", { value: "listed" }, `Cell bank listing checked (${listedCount})`),
          makeEl("option", { value: "unchecked" }, `Cell bank not checked (${diseaseModels.length - listedCount})`),
          makeEl("option", { value: "mapped" }, `In DepMap early-2026 release (${mappedCount})`),
          makeEl("option", { value: "unmapped" }, `Only in older DepMap release (${unmappedCount})`)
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
          ? "No cell lines to show"
          : `Showing cell lines ${startIdx + 1}–${startIdx + pageRows.length} of ${filtered.length}`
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
            ? `None of the ${rawModels.length} cell lines in the 2021 PedDep study are listed under “${selectedDisease}.”`
            : "No cell lines match this search and filter.";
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
              }, "Clear search and filters") : null,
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
          { label: "Cell line", sort: "name" },
          { label: "Cancer type", sort: "disease" },
          { label: "DepMap match", sort: "mapped" },
          { label: "Predicted drug effect", sort: "signal", describedBy: tableNoteId },
          { label: "Cell bank", sort: "repository" },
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
            : badge("Not checked", "unknown");
          const mapBadge = m.mapped
            ? badge("Matched", "info")
            : badge("Older release only", "warning");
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
            makeEl("div", { className: "p1-lineage-sub", title: "Lineage means the broad tissue or cell group the cancer came from." }, m.lineage ? `Tissue group: ${m.lineage}` : "Tissue group not recorded")
            ),
            makeEl("td", null, mapBadge),
            makeEl("td", null, signal
              ? makeEl("span", { title: `Computer estimate for the ${signal.cohort} cancer type using GDSC2 v8.5. It is not a lab test on ${m.name} or a result for a patient. Lower, more negative scores mean a stronger predicted effect; below −1 counts as a predicted hit.` },
                signal.drug,
                makeEl("span", { className: "p1-signal-z" }, `z = ${ctx.ui.formatNum(signal.z, 2)}`)
              )
              : makeEl("span", {
                className: "p1-lineage-sub",
                title: "The bundled drug experiment table has no data for this cancer type.",
              }, "No estimate")),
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
          "aria-label": "2021 PedDep cell line list, scrollable",
        },
        makeEl("table", { className: "p1-roster-table" },
          makeEl("caption", { className: "p1-visually-hidden" }, "Cell lines in the 2021 PedDep study"),
          thead, tbody)
        );

        rosterPane.replaceChildren(pagination, tableWrap,
          makeEl("p", { className: "p1-scroll-hint" }, "Scroll sideways to see all columns."),
          makeEl("p", { className: "p1-screening-note", id: tableNoteId },
          `Predicted drug effect: the lowest computer-estimated drug score (z-score) among ${drugCount} drugs in the GDSC2 v8.5 table for this cancer type. Lower, more negative scores mean a stronger predicted effect; below −1 counts as a predicted hit. This is not a lab test on the cell line or a result for a patient. “No estimate” means the table has no data for this cancer type.`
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
            inspectorPane.replaceChildren(makeEl("p", null, "No cell line is available to inspect."));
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
        }, review.updatedAt ? `Last saved ${savedStamp(review.updatedAt)}.` : "No review saved yet.");

        const statusSelect = makeEl("select", {
          id: statusSelectId,
          dataset: { focusKey: "review-status" },
        }, ...REVIEW_STATUSES.map((s) =>
          makeEl("option", { value: s, selected: s === review.status }, s === "Unreviewed" ? "Not reviewed" : s)
        ));
        statusSelect.value = review.status;

        const noteTextarea = makeEl("textarea", {
          id: noteInputId,
          maxLength: 2000,
          rows: 3,
          placeholder: "For example: whether the cell bank has stock, whether the cells grew, or notes about experiments",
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
          makeEl("p", { className: "p1-inspector-sub" }, "This review is saved only in this browser. It is included in files exported from this page.")
        ),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: statusSelectId }, "Review status"),
          statusSelect
        ),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: noteInputId }, "Your notes (up to 2,000 characters)"),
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
          ? link("Cellosaurus cell line record (CVCL_2213)", sources.identity?.url || "https://www.cellosaurus.org/CVCL_2213")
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
            " The listing does not confirm that cells are in stock or how long delivery will take."
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Not checked", "unknown"),
            " No cell bank catalog page has been checked for this cell line."
          );

        const embeddingLink = sources.embedding?.url ? link("26Q1 model table", sources.embedding.url) : null;
        const mappingNode = activeModel.mapped
          ? makeEl("span", { className: "p1-dl-inline" },
            badge("Found in this release", "info"),
            ` Cell line record in the early-2026 DepMap release (${activeModel.annotationRelease || "26Q1"}). `,
            embeddingLink
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Not in early-2026 release", "warning"),
            ` Found only in the older DepMap ${activeModel.annotationRelease || "20Q1"} records. `,
            embeddingLink
          );

        const inspectorHead = makeEl("div", { className: "p1-inspector-head" },
          makeEl("div", null,
            makeEl("p", { className: "p1-eyebrow" }, "Selected cell line"),
            makeEl("h3", null, activeModel.name),
            makeEl("p", { className: "p1-inspector-sub" },
              makeEl("code", null, activeModel.id),
              ` · Cancer type: ${activeModel.disease || "not recorded"} · Tissue group: ${activeModel.lineage || "not recorded"}`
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
          makeEl("dt", null, "Gene-switching experiment (CRISPR screen)"),
          makeEl("dd", null,
            activeModel.screening === "measured"
              ? badge("Results recorded", "verified")
              : badge(String(activeModel.screening || "Not known"), "unknown"),
            " This experiment switched off genes one at a time to find which ones cancer cells need to live. ",
            link("Read the 2021 study by Dharia et al.", activeModel.studyUrl || sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/")
          ),
          makeEl("dt", null, "DepMap match (early-2026 release)"),
          makeEl("dd", null, mappingNode),
          makeEl("dt", null, "Cell bank catalog listing"),
          makeEl("dd", null, repoNode),
          makeEl("dt", null, "Cell line catalogue record"),
          makeEl("dd", null, cellosaurusNode),
          makeEl("dt", null, "Strongest computer-estimated drug effect"),
          makeEl("dd", null, signal
            ? `${signal.drug} (predicted z-score = ${ctx.ui.formatNum(signal.z, 2)}). Computer estimate for the ${signal.cohort} cancer type (GDSC2 v8.5), not tested on this cell line or in patients. Lower, more negative means a stronger predicted effect; below −1 counts as a predicted hit.`
            : "No estimate: the drug experiment table has no data for this cancer type."),
          makeEl("dt", null, "Did the cells grow enough to store and share?"),
          makeEl("dd", null,
            badge("Not recorded", "unknown"),
            " Growth results in a separate catalog are totals. They are not linked to individual cell lines in the 2021 PedDep study."
          )
        );

        keepFocus(inspectorPane, () => inspectorPane.replaceChildren(
          inspectorHead,
          makeEl("p", { className: "p1-inspector-sub" }, "Check these records and open questions before a lab relies on this cell line."),
          evidenceDl,
          reviewForm
        ));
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
