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

  function sortModels(models) {
    return [...models].sort((a, b) => {
      const aListed = a.availability === "listed" ? 0 : 1;
      const bListed = b.availability === "listed" ? 0 : 1;
      if (aListed !== bListed) return aListed - bListed;
      const byName = String(a.name || "").localeCompare(String(b.name || ""));
      if (byName !== 0) return byName;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });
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

  function reviewTone(status) {
    if (status === "Reviewed") return "verified";
    if (status === "Needs follow-up") return "warning";
    return "unknown";
  }

  CME.registerFeature({
    id: "p1-roster-shortlist",
    prototype: "p1_audit_workbench",
    title: "PedDep 82-Model Roster & Evidence Inspector",
    slot: "primary",
    category: "Audit",
    variants: [
      { id: "split-drawer", label: "Split Roster + Evidence" },
      { id: "compact-matrix", label: "Compact Comparison Table" },
    ],
    defaultVariant: "split-drawer",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let searchQuery = "";
      let evidenceFilter = "all";
      let page = 0;
      let lastSelectedDisease = (initialCtx.state.get().selectedDisease || "").trim();
      let lastInspectorSignature = "";

      const { el } = initialCtx.ui;

      const searchId = initialCtx.uid("roster-search");
      const diseaseId = initialCtx.uid("roster-disease");
      const evidenceId = initialCtx.uid("roster-evidence");

      const searchInput = el("input", {
        id: searchId,
        type: "search",
        className: "p1-search-input",
        placeholder: "Search name, DepMap ID, disease, lineage…",
        "aria-label": "Search PedDep models by name, DepMap ID, disease, or lineage",
        onInput: (ev) => {
          searchQuery = ev.target.value || "";
          page = 0;
          renderDynamic();
        },
      });

      const diseaseSelect = el("select", {
        id: diseaseId,
        className: "p1-disease-select",
        "aria-label": "Filter PedDep roster by disease",
        onChange: (ev) => {
          page = 0;
          lastSelectedDisease = ev.target.value || "";
          currentCtx.state.set({ selectedDisease: ev.target.value });
        },
      });

      const evidenceSelect = el("select", {
        id: evidenceId,
        className: "p1-evidence-select",
        "aria-label": "Filter PedDep roster by evidence status",
        onChange: (ev) => {
          evidenceFilter = ev.target.value || "all";
          page = 0;
          renderDynamic();
        },
      });

      const filterBar = el("div", { className: "p1-filter-bar" },
        el("div", { className: "p1-filter-field p1-filter-search" },
          el("label", { htmlFor: searchId }, "Search models"),
          searchInput
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: diseaseId }, "Disease"),
          diseaseSelect
        ),
        el("div", { className: "p1-filter-field" },
          el("label", { htmlFor: evidenceId }, "Evidence status"),
          evidenceSelect
        )
      );

      const rosterPane = el("div", { className: "p1-roster-pane" });
      const inspectorPane = el("aside", {
        className: "p1-inspector",
        "aria-label": "Selected model evidence inspector",
      });
      const layoutHost = el("div", { className: "p1-roster-layout" }, rosterPane, inspectorPane);

      container.replaceChildren(el("h2", null, "Model roster"), filterBar, layoutHost);

      function getFilteredState() {
        const ctx = currentCtx;
        const st = ctx.state.get();
        const selectedDisease = (st.selectedDisease || "").trim();
        const rawModels = Array.isArray(ctx.data?.audit?.models) ? ctx.data.audit.models : [];
        const sortedModels = sortModels(rawModels);
        const matchDiseaseFn = ctx.data?.matchDisease;
        const q = searchQuery.trim().toLowerCase();

        const filtered = sortedModels.filter((m) => {
          if (!matchesDisease(m.disease, selectedDisease, matchDiseaseFn)) return false;
          if (evidenceFilter === "listed" && m.availability !== "listed") return false;
          if (evidenceFilter === "unchecked" && m.availability === "listed") return false;
          if (evidenceFilter === "mapped" && m.mapped !== true) return false;
          if (evidenceFilter === "unmapped" && m.mapped !== false) return false;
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
          filtered,
        };
      }

      function syncFilterControls(rawModels, selectedDisease) {
        const { el: makeEl } = currentCtx.ui;
        const modelDiseases = Array.from(
          new Set(rawModels.map((m) => m.disease).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b));

        const diseaseOptions = [
          makeEl("option", { value: "" }, `All diseases (${rawModels.length})`),
          ...modelDiseases.map((d) => makeEl("option", { value: d }, d)),
        ];
        if (selectedDisease && !modelDiseases.includes(selectedDisease)) {
          diseaseOptions.push(
            makeEl("option", { value: selectedDisease }, `${selectedDisease} (shared filter)`)
          );
        }
        diseaseSelect.replaceChildren(...diseaseOptions);
        diseaseSelect.value = selectedDisease;

        const listedCount = rawModels.filter((m) => m.availability === "listed").length;
        const uncheckedCount = rawModels.length - listedCount;
        const mappedCount = rawModels.filter((m) => m.mapped === true).length;
        const unmappedCount = rawModels.filter((m) => m.mapped === false).length;

        evidenceSelect.replaceChildren(
          makeEl("option", { value: "all" }, "All evidence"),
          makeEl("option", { value: "listed" }, `Repository listed (${listedCount})`),
          makeEl("option", { value: "unchecked" }, `Not yet checked (${uncheckedCount})`),
          makeEl("option", { value: "mapped" }, `Mapped in 26Q1 (${mappedCount})`),
          makeEl("option", { value: "unmapped" }, `Archival 20Q1 / unmapped (${unmappedCount})`)
        );
        evidenceSelect.value = evidenceFilter;
      }

      function renderRosterPane(stateSnap) {
        const ctx = currentCtx;
        const { el: makeEl, badge } = ctx.ui;
        const { st, selectedDisease, sortedModels, filtered } = stateSnap;
        const variant = ctx.variant === "compact-matrix" ? "compact-matrix" : "split-drawer";
        const pageSize = variant === "compact-matrix" ? 20 : 10;
        const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        if (page >= totalPages) page = totalPages - 1;
        if (page < 0) page = 0;

        const startIdx = page * pageSize;
        const pageRows = filtered.slice(startIdx, startIdx + pageSize);
        const shortlistSet = new Set(Array.isArray(st.shortlist) ? st.shortlist : []);

        const selectedModel = sortedModels.find((m) => m.id === st.selectedModelId)
          || filtered[0]
          || sortedModels[0]
          || null;
        const activeId = selectedModel ? selectedModel.id : "";

        const rangeLabel = filtered.length === 0
          ? "0 models match"
          : `Showing ${startIdx + 1}–${startIdx + pageRows.length} of ${filtered.length} models`;

        const pagination = makeEl("div", { className: "p1-pagination" },
          makeEl("span", { className: "p1-pagination-summary" }, rangeLabel),
          makeEl("div", { className: "p1-pagination-controls" },
            makeEl("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: page <= 0,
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
              disabled: page >= totalPages - 1 || filtered.length === 0,
              onClick: () => {
                if (page < totalPages - 1) {
                  page += 1;
                  renderRosterPane(getFilteredState());
                }
              },
            }, "Next")
          )
        );

        if (filtered.length === 0) {
          const emptyBox = makeEl("div", { className: "p1-empty-state" },
            makeEl("p", null, "No PedDep 2021 models match your current search and filter criteria."),
            makeEl("div", { className: "p1-empty-actions" },
              makeEl("button", {
                type: "button",
                className: "cme-btn cme-btn-primary",
                onClick: () => {
                  searchQuery = "";
                  evidenceFilter = "all";
                  page = 0;
                  searchInput.value = "";
                  evidenceSelect.value = "all";
                  renderDynamic();
                },
              }, "Reset local filters"),
              selectedDisease ? makeEl("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  page = 0;
                  lastSelectedDisease = "";
                  ctx.state.set({ selectedDisease: "" });
                },
              }, "Clear disease filter") : null
            )
          );
          rosterPane.replaceChildren(pagination, emptyBox);
          return;
        }

        const headers = ["Shortlist", "Model", "Disease", "DepMap 26Q1", "Top Drug Signal (pred.)", "Repository"];
        if (variant === "compact-matrix") headers.push("Growth", "CRISPR", "Local Review");

        const thead = makeEl("thead", null,
          makeEl("tr", null, ...headers.map((h) => makeEl("th", { scope: "col" }, h)))
        );

        const tbody = makeEl("tbody", null, ...pageRows.map((m) => {
          const isSelected = m.id === activeId;
          const isShortlisted = shortlistSet.has(m.id);
          const repoBadge = m.availability === "listed"
            ? badge(m.repository || "Listed", "verified")
            : badge("Not yet checked", "unknown");
          const mapBadge = m.mapped
            ? badge("Mapped", "info")
            : badge("Archival 20Q1", "unknown");
          const signal = topDrugSignal(ctx.data, m.disease);

          const shortlistCell = makeEl("td", null,
            makeEl("input", {
              type: "checkbox",
              checked: isShortlisted,
              "aria-label": `Shortlist ${m.name}`,
              onChange: () => ctx.state.toggleShortlist(m.id),
            })
          );

          const modelBtn = makeEl("button", {
            type: "button",
            className: "p1-model-select-btn",
            "aria-pressed": String(isSelected),
            onClick: () => ctx.state.set({ selectedModelId: m.id }),
          },
          makeEl("span", { className: "p1-model-name" }, m.name),
          makeEl("code", { className: "p1-model-id" }, m.id));

          const cells = [
            shortlistCell,
            makeEl("td", null, modelBtn),
            makeEl("td", null,
              makeEl("div", { className: "p1-disease-cell" }, m.disease || "—"),
              makeEl("div", { className: "p1-lineage-sub" }, m.lineage)
            ),
            makeEl("td", null, mapBadge),
            makeEl("td", null, signal
              ? makeEl("span", { title: `GDSC2 v8.5 · ${signal.cohort} cohort prediction` },
                signal.drug,
                makeEl("span", { className: "p1-signal-z" }, `z = ${ctx.ui.formatNum(signal.z, 2)}`)
              )
              : makeEl("span", { className: "p1-lineage-sub" }, "No matching cohort")),
            makeEl("td", null, repoBadge),
          ];

          if (variant === "compact-matrix") {
            const review = loadReview(m.id);
            cells.push(
              makeEl("td", null, badge("Unknown for this model", "unknown")),
              makeEl("td", null, badge(m.screening === "measured" ? "Measured" : String(m.screening || "Unknown"), "verified")),
              makeEl("td", null, badge(review.status, reviewTone(review.status)))
            );
          }

          return makeEl("tr", {
            className: isSelected ? "is-selected" : "",
            dataset: { modelId: m.id },
          }, ...cells);
        }));

        const tableWrap = makeEl("div", { className: "p1-table-wrap" },
          makeEl("table", { className: "p1-roster-table", "aria-label": "PedDep 2021 model roster" }, thead, tbody)
        );

        rosterPane.replaceChildren(pagination, tableWrap, makeEl("p", { className: "p1-screening-note" },
          "GDSC2 v8.5 scores are disease-cohort predictions. Lower z indicates greater predicted sensitivity."
        ));
      }

      function renderInspectorPane(stateSnap, forceRebuild = false) {
        const ctx = currentCtx;
        const { el: makeEl, badge, link } = ctx.ui;
        const { st, sortedModels, filtered } = stateSnap;
        const shortlistSet = new Set(Array.isArray(st.shortlist) ? st.shortlist : []);
        const sources = ctx.data?.audit?.sources || {};
        const variant = ctx.variant === "compact-matrix" ? "compact-matrix" : "split-drawer";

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
        const sig = `${activeModel.id}|${isShortlisted}|${variant}`;
        if (!forceRebuild && sig === lastInspectorSignature) {
          return;
        }
        lastInspectorSignature = sig;

        const review = loadReview(activeModel.id);
        const statusSelectId = ctx.uid("review-status");
        const noteInputId = ctx.uid("review-note");

        const feedbackEl = makeEl("p", {
          className: "p1-review-feedback",
          role: "status",
        }, review.updatedAt ? `Saved locally (${review.updatedAt.slice(0, 16).replace("T", " ")} UTC)` : "Stored locally in browser only.");

        const statusSelect = makeEl("select", {
          id: statusSelectId,
          "aria-label": `Local review status for ${activeModel.name}`,
        }, ...REVIEW_STATUSES.map((s) =>
          makeEl("option", { value: s, selected: s === review.status }, s)
        ));
        statusSelect.value = review.status;

        const noteTextarea = makeEl("textarea", {
          id: noteInputId,
          maxLength: 2000,
          rows: 3,
          placeholder: "Record stock check, growth confirmation, or screening note…",
          "aria-label": `Local review notes for ${activeModel.name}`,
        });
        noteTextarea.value = review.note;

        const persistLocalReview = (explicit) => {
          const saved = saveReview(activeModel.id, statusSelect.value, noteTextarea.value);
          if (saved) {
            feedbackEl.textContent = explicit
              ? `Saved locally at ${saved.updatedAt.slice(11, 19)} UTC.`
              : `Auto-saved locally (${saved.updatedAt.slice(11, 19)} UTC).`;
          }
          if (ctx.variant === "compact-matrix") {
            renderRosterPane(getFilteredState());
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
        makeEl("h4", null, "Local browser review"),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: statusSelectId }, "Review status"),
          statusSelect
        ),
        makeEl("div", { className: "p1-review-field" },
          makeEl("label", { htmlFor: noteInputId }, "Notes (max 2,000 chars)"),
          noteTextarea
        ),
        makeEl("div", { className: "p1-review-actions" },
          makeEl("button", {
            type: "submit",
            className: "cme-btn cme-btn-secondary",
          }, "Save review note"),
          feedbackEl
        ));

        const cellosaurusNode = activeModel.id === "ACH-000424"
          ? link("Cellosaurus CVCL_2213", sources.identity?.url || "https://www.cellosaurus.org/CVCL_2213")
          : link(
            `Search Cellosaurus (${activeModel.id})`,
            `https://www.cellosaurus.org/search?input=${encodeURIComponent(activeModel.id)}`
          );

        const repoNode = activeModel.availability === "listed"
          ? makeEl("span", { className: "p1-dl-inline" },
            badge(`Listed (${activeModel.repository})`, "verified"),
            activeModel.repositoryUrl ? " " : null,
            activeModel.repositoryUrl ? link(activeModel.repository, activeModel.repositoryUrl) : null
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Not yet checked", "unknown"),
            " Vendor catalog availability has not yet been checked for this model."
          );

        const mappingNode = activeModel.mapped
          ? makeEl("span", { className: "p1-dl-inline" },
            badge("Mapped in 26Q1", "verified"),
            " ",
            sources.embedding?.url ? link("26Q1 embedding dataset", sources.embedding.url) : null
          )
          : makeEl("span", { className: "p1-dl-inline" },
            badge("Unmapped — archival 20Q1 only", "warning"),
            " ",
            sources.embedding?.url ? link("26Q1 embedding dataset", sources.embedding.url) : null
          );

        const inspectorHead = makeEl("div", { className: "p1-inspector-head" },
          makeEl("div", null,
            makeEl("h3", null, activeModel.name),
            makeEl("p", { className: "p1-inspector-sub" },
              makeEl("code", null, activeModel.id),
              ` · ${activeModel.disease || "Unknown disease"} · ${activeModel.lineage || "Unknown lineage"}`
            )
          ),
          makeEl("button", {
            type: "button",
            className: `cme-btn ${isShortlisted ? "cme-btn-primary" : "cme-btn-secondary"}`,
            "aria-pressed": String(isShortlisted),
            onClick: () => ctx.state.toggleShortlist(activeModel.id),
          }, isShortlisted ? "Shortlisted ✓ (Remove)" : "+ Add to Shortlist")
        );

        const signal = topDrugSignal(ctx.data, activeModel.disease);
        const evidenceDl = makeEl("dl", { className: "p1-evidence-dl" },
          makeEl("dt", null, "Repository listing"),
          makeEl("dd", null, repoNode),
          makeEl("dt", null, "Repository check date"),
          makeEl("dd", null, activeModel.repositoryChecked || "Not yet checked"),
          makeEl("dt", null, "Cellosaurus identity"),
          makeEl("dd", null, cellosaurusNode),
          makeEl("dt", null, "CRISPR screening"),
          makeEl("dd", null,
            badge(activeModel.screening === "measured" ? "Measured" : String(activeModel.screening || "Unknown"), "verified"),
            " ",
            link("Dharia et al. 2021 (PMC8049517)", activeModel.studyUrl || sources.study?.url || "https://pmc.ncbi.nlm.nih.gov/articles/PMC8049517/")
          ),
          makeEl("dt", null, "Top predicted drug signal"),
          makeEl("dd", null, signal
            ? `${signal.drug} (z = ${ctx.ui.formatNum(signal.z, 2)}) · GDSC2 v8.5, ${signal.cohort} cohort`
            : "No matching GDSC2 disease cohort"),
          makeEl("dt", null, "Growth outcome"),
          makeEl("dd", null,
            badge("Unknown for this model", "unknown"),
            " Direct-patient catalog outcomes are aggregate only and not assigned to individual PedDep models."
          ),
          makeEl("dt", null, "26Q1 mapping status"),
          makeEl("dd", null, mappingNode),
          makeEl("dt", null, "Annotation release"),
          makeEl("dd", null, activeModel.annotationRelease || "Unknown")
        );

        inspectorPane.replaceChildren(inspectorHead, evidenceDl, reviewForm);
      }

      function renderDynamic(forceInspector = false) {
        const variant = currentCtx.variant === "compact-matrix" ? "compact-matrix" : "split-drawer";
        layoutHost.dataset.variant = variant;
        const snap = getFilteredState();
        syncFilterControls(snap.rawModels, snap.selectedDisease);
        renderRosterPane(snap);
        renderInspectorPane(snap, forceInspector);
      }

      renderDynamic(true);

      return {
        update(nextCtx) {
          const prevVariant = currentCtx.variant;
          currentCtx = nextCtx;
          const nextSelectedDisease = (nextCtx.state.get().selectedDisease || "").trim();
          if (nextSelectedDisease !== lastSelectedDisease) {
            lastSelectedDisease = nextSelectedDisease;
            page = 0;
          }
          renderDynamic(nextCtx.variant !== prevVariant);
        },
        unmount() {
          lastInspectorSignature = "";
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const models = ctx?.data?.audit?.models || [];
      if (models.length !== 82) {
        return { ok: false, reason: `Expected 82 PedDep models, got ${models.length}.` };
      }
      const tc71 = models.find((m) => m.id === "ACH-000424");
      if (!tc71 || tc71.availability !== "listed") {
        return { ok: false, reason: "Expected TC-71 (ACH-000424) availability to be 'listed'." };
      }
      const unknownCount = models.filter((m) => m.availability === "unknown").length;
      if (unknownCount !== 81) {
        return { ok: false, reason: `Expected 81 unchecked models with availability='unknown', got ${unknownCount}.` };
      }
      if (ctx?.host) {
        const badges = ctx.host.querySelectorAll(".cme-badge");
        for (const b of badges) {
          if (/unverified/i.test(b.textContent || "")) {
            return {
              ok: false,
              reason: `Disallowed 'Unverified' label detected in badge: '${b.textContent}'.`,
            };
          }
        }
        if (!ctx.host.querySelector(".p1-inspector")) {
          return { ok: false, reason: "Expected .p1-inspector element to be mounted." };
        }
      }
      return { ok: true };
    },
  });
})();
