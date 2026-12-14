(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before literature_verifier.js.");

  const FEATURE_ID = "p5-literature-verifier";
  const MAX_IMPORT_BYTES = 12 * 1024 * 1024;
  const DECISIONS = ["Pending", "Accept", "Reject"];
  const STRUCTURED_FIELDS = [
    "cell_line",
    "perturbation",
    "comparison",
    "readout",
    "outcome",
    "dataset_origin",
  ];
  const TRIAGE_PAGE_SIZE = 20;

  function validateReviewSchema(parsed) {
    return Boolean(
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.schema_version === 1 &&
      Array.isArray(parsed.papers) &&
      parsed.papers.length <= 1000 &&
      parsed.papers.every((p) =>
        p &&
        typeof p === "object" &&
        Array.isArray(p.passages) &&
        p.passages.length <= 100 &&
        p.passages.every((s) => s && typeof s.text === "string" && typeof s.location === "string")
      )
    );
  }

  function isSyntheticReview(review) {
    if (!review || typeof review !== "object") return false;
    if (review.provider === "Synthetic example") return true;
    return Array.isArray(review.papers) && review.papers.some((p) => p && p.source === "example");
  }

  function getPaperDecisionValue(paper) {
    const val = paper?.decision?.value;
    return DECISIONS.includes(val) ? val : "Pending";
  }

  function getPaperNotes(paper) {
    return typeof paper?.decision?.notes === "string" ? paper.decision.notes : "";
  }

  function decisionTone(val) {
    if (val === "Accept") return "verified";
    if (val === "Reject") return "fail";
    return "unknown";
  }

  function buildEuropePmcUrl(paper) {
    if (!paper || !paper.source || !paper.id || paper.source === "example") return null;
    return `https://europepmc.org/article/${encodeURIComponent(String(paper.source))}/${encodeURIComponent(String(paper.id))}`;
  }

  function countDecisions(papers) {
    const counts = {All: papers.length, Pending: 0, Accept: 0, Reject: 0};
    for (const p of papers) {
      counts[getPaperDecisionValue(p)] += 1;
    }
    return counts;
  }

  function buildAssessmentBox(ui, paper) {
    const a = paper?.assessment && typeof paper.assessment === "object" ? paper.assessment : {};
    const warningText = paper?.retrieval_warning || a.retrieval_warning || "";

    const metaBadges = ui.el("div", {className: "p5-assessment-meta"},
      a.status ? ui.badge(a.status, a.status === "needs_human_review" ? "warning" : "info") : null,
      a.label ? ui.badge(`Label: ${a.label}`, "predicted") : null,
      a.error ? ui.badge(`Error: ${a.error}`, "fail") : null,
      warningText ? ui.badge(`Warning: ${warningText}`, "warning") : null
    );

    const fieldNodes = [];
    for (const key of STRUCTURED_FIELDS) {
      if (a[key]) {
        fieldNodes.push(
          ui.el("div", {className: "p5-assessment-field"},
            ui.el("dt", null, key.replaceAll("_", " ")),
            ui.el("dd", null, String(a[key]))
          )
        );
      }
      if (a.support && a.support[key] && a.support[key].quote) {
        fieldNodes.push(
          ui.el("blockquote", {className: "p5-quote-block"},
            ui.el("span", {className: "p5-quote-caption"}, `${key.replaceAll("_", " ")} support quote: `),
            String(a.support[key].quote)
          )
        );
      }
    }

    return ui.el("div", {className: "p5-assessment-box"},
      ui.el("h4", {className: "p5-subhead"}, "Candidate Assessment (Requires Human Verification)"),
      metaBadges,
      a.quote ? ui.el("blockquote", {className: "p5-quote-block"},
        ui.el("span", {className: "p5-quote-caption"}, "Cited quote: "),
        String(a.quote)
      ) : null,
      fieldNodes.length ? ui.el("dl", {className: "p5-assessment-dl"}, ...fieldNodes) : null,
      a.reason ? ui.el("p", {className: "p5-assessment-reason"}, ui.el("strong", null, "Reason: "), String(a.reason)) : null,
      !a.status && !a.label && !a.quote && !fieldNodes.length && !a.reason
        ? ui.el("p", {className: "p5-empty-note"}, "No candidate automated assessment recorded; verify passages directly.")
        : null
    );
  }

  function buildPassagesBox(ui, paper) {
    const passages = Array.isArray(paper?.passages) ? paper.passages : [];
    const extUrl = buildEuropePmcUrl(paper);

    return ui.el("div", {className: "p5-passages-box"},
      ui.el("div", {className: "p5-passages-head"},
        ui.el("h4", {className: "p5-subhead"}, `Verbatim Passages (${passages.length})`),
        extUrl ? ui.link("View original paper ↗", extUrl) : null
      ),
      passages.length
        ? ui.el("div", {className: "p5-passages-list"},
          ...passages.map((passage) =>
            ui.el("article", {className: "p5-passage-item"},
              ui.el("h5", {className: "p5-passage-loc"}, passage.location || "Passage"),
              ui.el("p", {className: "p5-passage-text"}, passage.text || "")
            )
          )
        )
        : ui.el("p", {className: "p5-empty-note"}, "No passages attached to this record.")
    );
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Human-in-the-Loop Literature Verifier",
    slot: "secondary",
    category: "Literature Review",
    variants: [
      {id: "passage-split", label: "Passage & Quote Verifier"},
      {id: "triage-queue", label: "Decision Triage Queue"},
    ],
    defaultVariant: "passage-split",

    mount(container, ctx) {
      let currentCtx = ctx;
      let mounted = true;
      let review = typeof ctx?.data?.cloneExampleReview === "function"
        ? ctx.data.cloneExampleReview()
        : {schema_version: 1, question: "", provider: "Synthetic example", hit_count: 0, papers: []};
      let unsavedEdits = false;
      let selectedIndex = 0;
      let triageFilter = "All";
      let triagePage = 0;
      let statusMessage = "Loaded bundled synthetic example review (schema_version: 1).";
      let errorMessage = "";

      let summaryHostEl = null;
      let statusEl = null;
      let errorEl = null;
      let fileInputEl = null;

      function updateSummaryAndStatus() {
        if (!mounted) return;
        const ui = currentCtx.ui;
        const papers = Array.isArray(review?.papers) ? review.papers : [];
        const counts = countDecisions(papers);
        const isSynthetic = isSyntheticReview(review);

        if (summaryHostEl) {
          summaryHostEl.replaceChildren(
            ui.el("div", {className: "p5-summary-badges"},
              isSynthetic ? ui.badge("Synthetic example", "warning") : ui.badge("Local review JSON", "info"),
              unsavedEdits ? ui.badge("Unsaved edits", "warning") : ui.badge("Saved / Clean", "verified")
            ),
            ui.el("div", {className: "p5-summary-stats"},
              ui.el("strong", null, review?.question || "Literature Review"),
              ui.el("span", {className: "p5-summary-meta"},
                `${review?.provider || "Local retrieval"} · ${papers.length} retrieved (hit_count: ${review?.hit_count ?? "unknown"}) · Pending: ${counts.Pending} · Accept: ${counts.Accept} · Reject: ${counts.Reject}`
              )
            )
          );
        }
        if (statusEl) statusEl.textContent = statusMessage;
        if (errorEl) {
          errorEl.textContent = errorMessage;
          errorEl.hidden = !errorMessage;
        }
      }

      function buildDecisionControls(paper, idx, onDecisionBadgeUpdate) {
        const ui = currentCtx.ui;
        const decId = currentCtx.uid(`decision-${idx}`);
        const notesId = currentCtx.uid(`notes-${idx}`);
        const paperLabel = paper?.title || paper?.id || `Paper ${idx + 1}`;
        const currentVal = getPaperDecisionValue(paper);
        const currentNotes = getPaperNotes(paper);

        const selectEl = ui.el("select", {
          id: decId,
          value: currentVal,
          "aria-label": `Reviewer decision for ${paperLabel}`,
          onChange: (ev) => {
            const nextVal = DECISIONS.includes(ev.target.value) ? ev.target.value : "Pending";
            paper.decision = {
              value: nextVal,
              notes: getPaperNotes(paper),
            };
            unsavedEdits = true;
            statusMessage = `Updated decision for "${paperLabel}" to ${nextVal}. Export review-decisions.json to save.`;
            errorMessage = "";
            if (typeof onDecisionBadgeUpdate === "function") onDecisionBadgeUpdate(nextVal);
            updateSummaryAndStatus();
          },
        }, ...DECISIONS.map((opt) =>
          ui.el("option", {value: opt, selected: opt === currentVal}, opt)
        ));

        const notesEl = ui.el("input", {
          id: notesId,
          type: "text",
          value: currentNotes,
          placeholder: "Add verification notes or quote discrepancy…",
          "aria-label": `Reviewer notes for ${paperLabel}`,
          onInput: (ev) => {
            paper.decision = {
              value: getPaperDecisionValue(paper),
              notes: ev.target.value,
            };
            unsavedEdits = true;
            statusMessage = `Edited notes for "${paperLabel}". Export review-decisions.json to save.`;
            updateSummaryAndStatus();
          },
        });

        return ui.el("div", {className: "p5-decision-bar"},
          ui.el("div", {className: "p5-decision-field"},
            ui.el("label", {htmlFor: decId}, "Decision"),
            selectEl
          ),
          ui.el("div", {className: "p5-notes-field"},
            ui.el("label", {htmlFor: notesId}, "Reviewer notes"),
            notesEl
          )
        );
      }

      function renderPassageSplit(ui, papers) {
        if (!papers.length) {
          return ui.el("p", {className: "p5-empty-note"}, "This review export contains 0 papers.");
        }
        if (selectedIndex >= papers.length) selectedIndex = 0;
        if (selectedIndex < 0) selectedIndex = 0;

        const paper = papers[selectedIndex];
        const decVal = getPaperDecisionValue(paper);
        const badgeHost = ui.el("span", {className: "p5-paper-dec-badge"}, ui.badge(decVal, decisionTone(decVal)));

        const controls = [];
        if (papers.length > 1) {
          const jumpId = currentCtx.uid("paper-select");
          controls.push(
            ui.el("div", {className: "p5-paper-pager"},
              ui.el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                disabled: selectedIndex === 0,
                onClick: () => { selectedIndex = Math.max(0, selectedIndex - 1); render(); },
              }, "Previous paper"),
              ui.el("label", {htmlFor: jumpId, className: "p5-pager-label"},
                "Inspect paper",
                ui.el("select", {
                  id: jumpId,
                  value: String(selectedIndex),
                  "aria-label": "Select paper to inspect",
                  onChange: (ev) => {
                    selectedIndex = Number(ev.target.value) || 0;
                    render();
                  },
                }, ...papers.map((p, idx) =>
                  ui.el("option", {
                    value: String(idx),
                    selected: idx === selectedIndex,
                  }, `${idx + 1}. ${p.title || p.id || `Paper ${idx + 1}`} [${getPaperDecisionValue(p)}]`)
                ))
              ),
              ui.el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                disabled: selectedIndex >= papers.length - 1,
                onClick: () => { selectedIndex = Math.min(papers.length - 1, selectedIndex + 1); render(); },
              }, "Next paper")
            )
          );
        }

        const extUrl = buildEuropePmcUrl(paper);
        const card = ui.el("article", {className: "p5-paper-card"},
          ui.el("header", {className: "p5-paper-head"},
            ui.el("div", null,
              ui.el("h3", {className: "p5-paper-title"}, paper.title || paper.id || `Paper ${selectedIndex + 1}`),
              ui.el("p", {className: "p5-paper-id"},
                `Source: ${paper.source || "unknown"} · ID: ${paper.id || "—"}`,
                extUrl ? " · " : null,
                extUrl ? ui.link("View original paper ↗", extUrl) : null
              )
            ),
            badgeHost
          ),
          ui.el("div", {className: "p5-split-grid"},
            buildPassagesBox(ui, paper),
            buildAssessmentBox(ui, paper)
          ),
          buildDecisionControls(paper, selectedIndex, (nextVal) => {
            badgeHost.replaceChildren(ui.badge(nextVal, decisionTone(nextVal)));
          })
        );

        return ui.el("div", {className: "p5-split-wrap"}, ...controls, card);
      }

      function renderTriageQueue(ui, papers) {
        const counts = countDecisions(papers);
        const filterBar = ui.el("div", {className: "p5-filter-pills", role: "group", "aria-label": "Filter triage queue by decision"},
          ...["All", ...DECISIONS].map((f) =>
            ui.el("button", {
              type: "button",
              className: "p5-preset-chip",
              "aria-pressed": String(triageFilter === f),
              onClick: () => {
                triageFilter = f;
                triagePage = 0;
                render();
              },
            }, `${f} (${counts[f]})`)
          )
        );

        const indexed = papers.map((paper, idx) => ({paper, idx}));
        const filtered = triageFilter === "All"
          ? indexed
          : indexed.filter(({paper}) => getPaperDecisionValue(paper) === triageFilter);

        const totalPages = Math.max(1, Math.ceil(filtered.length / TRIAGE_PAGE_SIZE));
        if (triagePage >= totalPages) triagePage = totalPages - 1;
        const start = triagePage * TRIAGE_PAGE_SIZE;
        const pageSlice = filtered.slice(start, start + TRIAGE_PAGE_SIZE);

        const queueList = ui.el("div", {
          className: "p5-triage-table",
          role: "region",
          "aria-label": "Literature decision triage queue",
        },
        pageSlice.length
          ? pageSlice.map(({paper, idx}) => {
            const decVal = getPaperDecisionValue(paper);
            const a = paper?.assessment || {};
            const extUrl = buildEuropePmcUrl(paper);
            const rowBadgeHost = ui.el("span", {className: "p5-row-dec-badge"}, ui.badge(decVal, decisionTone(decVal)));

            return ui.el("article", {className: "p5-paper-card p5-triage-item"},
              ui.el("div", {className: "p5-triage-head"},
                ui.el("div", null,
                  ui.el("h3", {className: "p5-paper-title"}, paper.title || paper.id || `Paper ${idx + 1}`),
                  ui.el("div", {className: "p5-triage-meta"},
                    rowBadgeHost,
                    a.status ? ui.badge(a.status, "warning") : null,
                    a.label ? ui.badge(a.label, "predicted") : null,
                    ui.el("span", {className: "p5-paper-id"}, `${paper.source || "unknown"}:${paper.id || "—"}`),
                    extUrl ? ui.link("View original paper ↗", extUrl) : null
                  )
                )
              ),
              a.quote ? ui.el("blockquote", {className: "p5-quote-block"}, String(a.quote)) : null,
              buildDecisionControls(paper, idx, (nextVal) => {
                rowBadgeHost.replaceChildren(ui.badge(nextVal, decisionTone(nextVal)));
              }),
              ui.el("details", {className: "p5-triage-details"},
                ui.el("summary", null, `Inspect full passages (${paper.passages?.length || 0}) & candidate fields`),
                buildPassagesBox(ui, paper),
                buildAssessmentBox(ui, paper)
              )
            );
          })
          : [ui.el("p", {className: "p5-empty-note"}, `No papers currently marked "${triageFilter}".`)]
        );

        const pagination = filtered.length > TRIAGE_PAGE_SIZE
          ? ui.el("div", {className: "p5-paper-pager"},
            ui.el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: triagePage === 0,
              onClick: () => { triagePage = Math.max(0, triagePage - 1); render(); },
            }, "Previous page"),
            ui.el("span", null, `Showing ${start + 1}–${start + pageSlice.length} of ${filtered.length}`),
            ui.el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: triagePage >= totalPages - 1,
              onClick: () => { triagePage = Math.min(totalPages - 1, triagePage + 1); render(); },
            }, "Next page")
          )
          : null;

        return ui.el("div", {className: "p5-triage-wrap"}, filterBar, queueList, pagination);
      }

      function render() {
        if (!mounted) return;
        const ui = currentCtx.ui;
        const variant = currentCtx.variant || "passage-split";
        const papers = Array.isArray(review?.papers) ? review.papers : [];
        const fileInputId = currentCtx.uid("review-file");

        fileInputEl = ui.el("input", {
          id: fileInputId,
          type: "file",
          accept: ".json,application/json",
          hidden: true,
          "aria-label": "Choose version 1 review JSON file",
          onChange: async (ev) => {
            const file = ev.target.files?.[0];
            if (!file) return;
            try {
              if (file.size > MAX_IMPORT_BYTES) {
                throw new Error("Choose a review JSON file smaller than 12 MiB.");
              }
              const text = await file.text();
              let parsed;
              try {
                parsed = JSON.parse(text);
              } catch (parseErr) {
                throw new Error(`Invalid JSON syntax: ${parseErr.message}`);
              }
              if (!validateReviewSchema(parsed)) {
                throw new Error("Schema mismatch: expected a version 1 review JSON export (schema_version: 1, papers[], passages[{location, text}]).");
              }
              if (!mounted) return;
              review = parsed;
              unsavedEdits = false;
              selectedIndex = 0;
              triagePage = 0;
              triageFilter = "All";
              errorMessage = "";
              statusMessage = `Imported "${file.name}" (${parsed.papers.length} paper(s), schema_version 1).`;
              render();
            } catch (err) {
              if (!mounted) return;
              errorMessage = err?.message || "Failed to import review JSON.";
              updateSummaryAndStatus();
            }
          },
        });

        const toolbar = ui.el("div", {className: "p5-verifier-toolbar"},
          fileInputEl,
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              if (fileInputEl) {
                fileInputEl.value = "";
                fileInputEl.click();
              }
            },
          }, "Open Review JSON"),
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => {
              if (typeof currentCtx?.data?.cloneExampleReview === "function") {
                review = currentCtx.data.cloneExampleReview();
                unsavedEdits = false;
                selectedIndex = 0;
                triagePage = 0;
                triageFilter = "All";
                errorMessage = "";
                statusMessage = "Reloaded bundled synthetic example review (schema_version: 1).";
                render();
              }
            },
          }, "Load Synthetic Example"),
          ui.el("button", {
            type: "button",
            className: "cme-btn cme-btn-primary",
            onClick: () => {
              ui.downloadText("review-decisions.json", JSON.stringify(review, null, 2), "application/json");
              unsavedEdits = false;
              errorMessage = "";
              statusMessage = `Exported review-decisions.json (${papers.length} paper(s)).`;
              updateSummaryAndStatus();
            },
          }, "Export review-decisions.json")
        );

        summaryHostEl = ui.el("div", {className: "p5-verifier-summary"});
        statusEl = ui.el("p", {className: "p5-verifier-status", role: "status"});
        errorEl = ui.el("p", {className: "p5-verifier-error", role: "alert", hidden: true});

        const syntheticNotice = isSyntheticReview(review)
          ? ui.el("div", {className: "p5-synthetic-notice"},
            ui.badge("Synthetic example", "warning"),
            ui.el("span", null, "This record is a fictional demonstration example, not a real Europe PMC literature search. Open a local version 1 review JSON export to verify real extracted quotes.")
          )
          : null;

        const header = ui.el("header", {className: "p5-feat-header"},
          ui.el("div", null,
            ui.el("h2", {className: "p5-feat-title"},
              variant === "triage-queue"
                ? "Literature Decision Triage Queue"
                : "Human-in-the-Loop Literature Verifier"
            ),
            ui.el("p", {className: "p5-feat-subtitle"},
              "Verify automated candidate quotes against verbatim passages locally. Nothing leaves your browser."
            )
          ),
          ui.badge("Schema v1", "info")
        );

        const bodyContent = variant === "triage-queue"
          ? renderTriageQueue(ui, papers)
          : renderPassageSplit(ui, papers);

        const root = ui.el("section", {
          className: "p5-verifier",
          dataset: {variant},
        },
        header,
        toolbar,
        summaryHostEl,
        syntheticNotice,
        errorEl,
        statusEl,
        bodyContent
        );

        container.replaceChildren(root);
        updateSummaryAndStatus();
      }

      render();

      return {
        update(nextCtx) {
          if (!mounted) return;
          currentCtx = nextCtx;
          render();
        },
        unmount() {
          mounted = false;
          summaryHostEl = null;
          statusEl = null;
          errorEl = null;
          fileInputEl = null;
          container.replaceChildren();
        },
      };
    },

    validate(ctx) {
      const sample = typeof ctx?.data?.cloneExampleReview === "function"
        ? ctx.data.cloneExampleReview()
        : null;
      if (!validateReviewSchema(sample) || sample.papers.length < 1) {
        return {
          ok: false,
          reason: "cloneExampleReview() did not return a valid schema_version=1 review with >=1 paper.",
        };
      }
      return {
        ok: true,
        detail: `Example review verified (schema_version=${sample.schema_version}, papers=${sample.papers.length}).`,
      };
    },
  });
})();
