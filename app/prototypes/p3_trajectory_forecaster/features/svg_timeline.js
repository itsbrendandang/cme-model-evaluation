(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before p3_trajectory_forecaster/features/svg_timeline.js.");
  }

  const FEATURE_ID = "p3-svg-timeline";
  const PROTOTYPE_ID = "p3_trajectory_forecaster";
  const STORAGE_KEY = "cme.p3.timeline.v1";
  const TIMELINE_SCHEMA = "cme.timeline.v1";
  const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
  const MAX_IMPORT_RECORDS = 10000;

  const BASIS_LABELS = {
    observation: "Lab observation",
    workflow: "Workflow record",
    release: "Public release",
  };

  const TRACK_ORDER = ["observation", "workflow", "release"];

  const TRACK_STYLE = {
    observation: {
      shortLabel: "Lab observation",
      laneTop: 28,
      laneHeight: 68,
      centerY: 62,
      laneFill: "#F9FAFB",
      laneStroke: "#E5E7EB",
      railStroke: "#93C5FD",
      nodeFill: "#0066CC",
      nodeStroke: "#0052A3",
      textFill: "#111827",
    },
    workflow: {
      shortLabel: "Workflow record",
      laneTop: 106,
      laneHeight: 68,
      centerY: 140,
      laneFill: "#F9FAFB",
      laneStroke: "#E5E7EB",
      railStroke: "#CBD5E1",
      nodeFill: "#4B5563",
      nodeStroke: "#1F2937",
      textFill: "#111827",
    },
    release: {
      shortLabel: "Public release",
      laneTop: 184,
      laneHeight: 68,
      centerY: 218,
      laneFill: "#F9FAFB",
      laneStroke: "#E5E7EB",
      railStroke: "#86EFAC",
      nodeFill: "#16A34A",
      nodeStroke: "#15803D",
      textFill: "#111827",
    },
  };

  const DEMO_COHORT_TEMPLATE = [
    {
      model: "DEMO-EWING-01",
      date: "2025-10-03",
      basis: "workflow",
      milestone: "Biopsy intake ticket opened & tissue triage logged",
      source: "Fictional LIMS intake ticket #T-1042 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-10-14",
      basis: "observation",
      milestone: "First attached tumor colonies observed at P0",
      source: "Fictional lab notebook p. 18, initial outgrowth (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-11-26",
      basis: "observation",
      milestone: "Continuous expansion confirmed at passage P10",
      source: "Fictional lab expansion log p. 44 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-12-09",
      basis: "workflow",
      milestone: "STR authentication & mycoplasma QC panel cleared",
      source: "Fictional QC workflow ticket #QC-881 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2026-01-19",
      basis: "workflow",
      milestone: "Cryovial bank queued for 26Q1 screening handoff",
      source: "Fictional biobank dispatch log #BIO-319 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-EWING-01",
      date: "2026-03-04",
      basis: "release",
      milestone: "Published in verified catalog & 26Q1 screening manifest",
      source: "Fictional public release manifest v26Q1 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2025-11-12",
      basis: "workflow",
      milestone: "Medulloblastoma specimen accessioned in Neuro-Onc queue",
      source: "Fictional accession workflow log #ACC-209 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2025-11-24",
      basis: "observation",
      milestone: "Initial neurosphere clusters formed in NSA medium",
      source: "Fictional lab culture log p. 7 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2026-01-15",
      basis: "observation",
      milestone: "Passage P4 split; slower doubling time recorded",
      source: "Fictional lab culture log p. 29 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-MB-02",
      date: "2026-02-22",
      basis: "workflow",
      milestone: "Growth gate check scheduled prior to sequencing handoff",
      source: "Fictional workflow ticket #WF-512 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-09-08",
      basis: "workflow",
      milestone: "Rhabdomyosarcoma resection registered for culture attempt",
      source: "Fictional intake ticket #T-0915 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-09-21",
      basis: "observation",
      milestone: "Sparse fibroblast-rich outgrowth observed at P1",
      source: "Fictional lab microscopy log p. 11 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-11-04",
      basis: "observation",
      milestone: "Senescence and growth arrest documented at passage P3",
      source: "Fictional lab expansion log p. 33 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-11-18",
      basis: "workflow",
      milestone: "Attempt terminated at closeout review after growth arrest",
      source: "Fictional closeout ticket #TERM-074 (illustrative)",
      review: "verified",
    },
  ];

  let nextUidSeq = 1;
  function attachUid(rec) {
    return {
      _uid: `tl-${nextUidSeq++}`,
      model: rec.model,
      date: rec.date,
      basis: rec.basis,
      milestone: rec.milestone,
      source: rec.source,
      review: rec.review,
    };
  }

  function stripUid(rec) {
    return {
      model: rec.model,
      date: rec.date,
      basis: rec.basis,
      milestone: rec.milestone,
      source: rec.source,
      review: rec.review,
    };
  }

  function cloneDemoRecords() {
    return DEMO_COHORT_TEMPLATE.map((r) => attachUid(r));
  }

  function isValidCalendarDate(d) {
    if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const ms = Date.parse(`${d}T00:00:00Z`);
    if (!Number.isFinite(ms)) return false;
    return new Date(ms).toISOString().slice(0, 10) === d;
  }

  function validateRecord(row) {
    if (!row || typeof row !== "object") {
      throw new Error("Each timeline record must be an object.");
    }
    if (!Object.hasOwn(BASIS_LABELS, row.basis)) {
      throw new Error("Each record needs a track basis: observation, workflow, or release.");
    }
    if (!["pending", "verified"].includes(row.review)) {
      throw new Error("Each record needs a review status of 'pending' or 'verified'.");
    }
    const limits = { model: 100, milestone: 200, source: 300 };
    for (const [key, limit] of Object.entries(limits)) {
      if (typeof row[key] !== "string" || !row[key].trim() || row[key].length > limit) {
        throw new Error(`Each record needs a non-empty ${key} (<= ${limit} characters).`);
      }
    }
    if (!isValidCalendarDate(row.date)) {
      throw new Error("Each record needs a valid calendar date in YYYY-MM-DD format.");
    }
    return {
      model: row.model.trim(),
      date: row.date,
      basis: row.basis,
      milestone: row.milestone.trim(),
      source: row.source.trim(),
      review: row.review,
    };
  }

  function diffDaysUtc(fromIso, toIso) {
    const a = Date.parse(`${fromIso}T00:00:00Z`);
    const b = Date.parse(`${toIso}T00:00:00Z`);
    return Math.round((b - a) / 86400000);
  }

  function formatSignedDays(days) {
    if (days > 0) return `+${days}d`;
    if (days < 0) return `−${Math.abs(days)}d`;
    return "0d";
  }

  function sortRecordsChrono(list) {
    return list.slice().sort((a, b) => {
      const d = a.date.localeCompare(b.date);
      if (d !== 0) return d;
      const ta = TRACK_ORDER.indexOf(a.basis);
      const tb = TRACK_ORDER.indexOf(b.basis);
      if (ta !== tb) return ta - tb;
      return a.milestone.localeCompare(b.milestone);
    });
  }

  function inferModelStatus(modelRows) {
    if (modelRows.some((r) => r.basis === "release")) return "Completed";
    const terminated = modelRows.some((r) => /\b(terminat|aborted|closed out|arrest|failed)\b/i.test(`${r.milestone} ${r.source}`));
    return terminated ? "Terminated" : "In progress";
  }

  function statusTone(status) {
    if (status === "Completed") return "verified";
    if (status === "Terminated") return "fail";
    return "info";
  }

  function readLocalState() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schema !== TIMELINE_SCHEMA || !Array.isArray(parsed.records)) return null;
      if (parsed.records.length > MAX_IMPORT_RECORDS) return null;
      const validated = parsed.records.map((r) => attachUid(validateRecord(r)));
      return {
        isFictional: parsed.cohortType !== "local-private",
        modifiedDemo: Boolean(parsed.modifiedDemo),
        records: validated,
      };
    } catch {
      return null;
    }
  }

  function writeLocalState(isFictional, modifiedDemo, records) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        schema: TIMELINE_SCHEMA,
        savedAt: new Date().toISOString(),
        cohortType: isFictional ? "fictional-demo" : "local-private",
        modifiedDemo: Boolean(modifiedDemo),
        records: records.map(stripUid),
      }));
    } catch {
      // Ignore storage quota or private-mode restrictions.
    }
  }

  function buildAxisTicks(minMs, maxMs) {
    const span = maxMs - minMs;
    if (span <= 0) {
      return [{ ms: minMs, label: new Date(minMs).toISOString().slice(0, 10) }];
    }
    const count = 4;
    const ticks = [];
    for (let i = 0; i <= count; i++) {
      const ms = Math.round(minMs + (span * i) / count);
      const label = new Date(ms).toISOString().slice(0, 10);
      if (!ticks.length || ticks[ticks.length - 1].label !== label) {
        ticks.push({ ms, label });
      }
    }
    return ticks;
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Multi-Track Milestone Timeline",
    slot: "primary",
    category: "Trajectory",
    variants: [
      { id: "svg-axis", label: "SVG Multi-Track Axis" },
      { id: "audit-list", label: "Chronological Audit List" },
    ],
    defaultVariant: "svg-axis",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let externalVariant = initialCtx.variant || "svg-axis";
      let activeMode = externalVariant;
      let unmounted = false;
      let importSeq = 0;

      const saved = !initialCtx.sandbox ? readLocalState() : null;
      let isFictional = saved ? saved.isFictional : true;
      let modifiedDemo = saved ? saved.modifiedDemo : false;
      let records = saved ? saved.records : cloneDemoRecords();
      let selectedModel = records.length ? records[0].model : "";
      let selectedNodeUid = records.length ? records[0]._uid : "";
      let statusMessage = "";
      let draftModel = selectedModel;
      let draftDate = "";
      let draftBasis = "observation";
      let draftMilestone = "";
      let draftSource = "";

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-timeline-panel",
        "aria-label": "Multi-track model establishment milestone timeline",
      });
      container.replaceChildren(root);

      function saveIfPersistent() {
        if (!currentCtx.sandbox) {
          writeLocalState(isFictional, modifiedDemo, records);
        }
      }

      function getSortedModelNames() {
        const set = new Set(records.map((r) => r.model));
        return Array.from(set).sort((a, b) => a.localeCompare(b));
      }

      function syncSelections() {
        const models = getSortedModelNames();
        if (!models.length) {
          selectedModel = "";
          selectedNodeUid = "";
          return;
        }
        if (!models.includes(selectedModel)) {
          selectedModel = models[0];
        }
        const modelRows = sortRecordsChrono(records.filter((r) => r.model === selectedModel));
        if (!modelRows.some((r) => r._uid === selectedNodeUid)) {
          selectedNodeUid = modelRows.length ? modelRows[0]._uid : "";
        }
      }

      function buildTimelineSvg(modelRows, firstObs, firstRelease, ui) {
        const { svgEl } = ui;
        const width = 880;
        const height = 300;
        const axisLeft = 200;
        const axisRight = 845;
        const axisSpan = axisRight - axisLeft;
        const axisY = 264;

        const svg = svgEl("svg", {
          className: "p3-timeline-svg",
          viewBox: `0 0 ${width} ${height}`,
          role: "img",
          "aria-label": `Multi-track milestone SVG timeline for ${selectedModel || "no selected model"}`,
        });

        svg.appendChild(svgEl("rect", {
          x: 0,
          y: 0,
          width,
          height,
          rx: 10,
          fill: "#ffffff",
          stroke: "#d9e2dc",
        }));

        const trackCounts = {
          observation: modelRows.filter((r) => r.basis === "observation").length,
          workflow: modelRows.filter((r) => r.basis === "workflow").length,
          release: modelRows.filter((r) => r.basis === "release").length,
        };

        for (const trackKey of TRACK_ORDER) {
          const st = TRACK_STYLE[trackKey];
          const lane = svgEl("g", {
            className: "p3-svg-lane",
            "data-track": trackKey,
          });
          lane.appendChild(svgEl("rect", {
            x: 10,
            y: st.laneTop,
            width: 860,
            height: st.laneHeight,
            rx: 8,
            fill: st.laneFill,
            stroke: st.laneStroke,
            "stroke-width": 1,
          }));
          lane.appendChild(svgEl("text", {
            x: 20,
            y: st.centerY - 4,
            fill: st.textFill,
            "font-size": 12.5,
            "font-weight": 700,
          }, st.shortLabel));
          lane.appendChild(svgEl("text", {
            x: 20,
            y: st.centerY + 13,
            fill: "#536864",
            "font-size": 11,
          }, `${trackCounts[trackKey]} event${trackCounts[trackKey] === 1 ? "" : "s"}`));
          lane.appendChild(svgEl("line", {
            x1: axisLeft,
            y1: st.centerY,
            x2: axisRight,
            y2: st.centerY,
            stroke: st.railStroke,
            "stroke-width": 2,
            "stroke-linecap": "round",
          }));
          svg.appendChild(lane);
        }

        svg.appendChild(svgEl("line", {
          x1: axisLeft,
          y1: axisY,
          x2: axisRight,
          y2: axisY,
          stroke: "#7d9489",
          "stroke-width": 1.5,
        }));

        if (!modelRows.length) {
          svg.appendChild(svgEl("text", {
            x: (axisLeft + axisRight) / 2,
            y: 144,
            "text-anchor": "middle",
            fill: "#536864",
            "font-size": 13,
          }, "No milestones recorded for this model yet."));
          return svg;
        }

        const timestamps = modelRows.map((r) => Date.parse(`${r.date}T00:00:00Z`));
        const minMs = Math.min(...timestamps);
        const maxMs = Math.max(...timestamps);
        const spanMs = maxMs - minMs;

        const mapX = (isoDate) => {
          if (spanMs <= 0) return (axisLeft + axisRight) / 2;
          const ms = Date.parse(`${isoDate}T00:00:00Z`);
          return axisLeft + ((ms - minMs) / spanMs) * axisSpan;
        };

        const ticks = buildAxisTicks(minMs, maxMs);
        for (const tick of ticks) {
          const tx = spanMs <= 0
            ? (axisLeft + axisRight) / 2
            : axisLeft + ((tick.ms - minMs) / spanMs) * axisSpan;
          svg.appendChild(svgEl("line", {
            x1: tx.toFixed(1),
            y1: axisY,
            x2: tx.toFixed(1),
            y2: axisY + 6,
            stroke: "#536864",
            "stroke-width": 1.2,
          }));
          svg.appendChild(svgEl("text", {
            x: tx.toFixed(1),
            y: axisY + 20,
            "text-anchor": "middle",
            fill: "#425752",
            "font-size": 10.5,
            "font-family": "var(--mono, monospace)",
          }, tick.label));
        }

        // Draw lead-time delta bracket between first observation and release (or full tracked span).
        const bracketFrom = firstObs && firstRelease ? firstObs : modelRows[0];
        const bracketTo = firstObs && firstRelease ? firstRelease : modelRows[modelRows.length - 1];
        if (bracketFrom && bracketTo && bracketFrom.date !== bracketTo.date) {
          const x1 = mapX(bracketFrom.date);
          const x2 = mapX(bracketTo.date);
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const midX = (leftX + rightX) / 2;
          const deltaDays = diffDaysUtc(bracketFrom.date, bracketTo.date);
          const labelText = firstObs && firstRelease
            ? `${diffDaysUtc(firstObs.date, firstRelease.date)}d · lab obs → release`
            : `${Math.abs(deltaDays)}d · earliest → latest`;

          const bracketGroup = svgEl("g", { className: "p3-svg-delta-bracket" });
          bracketGroup.appendChild(svgEl("path", {
            d: `M ${leftX.toFixed(1)} 22 L ${leftX.toFixed(1)} 14 L ${rightX.toFixed(1)} 14 L ${rightX.toFixed(1)} 22`,
            fill: "none",
            stroke: firstObs && firstRelease ? "#0066CC" : "#6B7280",
            "stroke-width": 1.5,
            "stroke-dasharray": "4 3",
          }));
          bracketGroup.appendChild(svgEl("rect", {
            x: (midX - 96).toFixed(1),
            y: 4,
            width: 192,
            height: 18,
            rx: 9,
            fill: firstObs && firstRelease ? "#EFF6FF" : "#F3F4F6",
            stroke: firstObs && firstRelease ? "#BFDBFE" : "#D1D5DB",
          }));
          bracketGroup.appendChild(svgEl("text", {
            x: midX.toFixed(1),
            y: 16.5,
            "text-anchor": "middle",
            fill: firstObs && firstRelease ? "#0052A3" : "#374151",
            "font-size": 10.5,
            "font-weight": 600,
            "font-family": "var(--p3-font-mono, monospace)",
          }, labelText));
          svg.appendChild(bracketGroup);
        }

        // Position nodes per track with slight vertical stagger if adjacent nodes are close horizontally.
        for (const trackKey of TRACK_ORDER) {
          const st = TRACK_STYLE[trackKey];
          const trackNodes = modelRows.filter((r) => r.basis === trackKey);
          const offsets = [0, -11, 11, -18, 18];
          let prevX = -999;
          let staggerIdx = 0;

          for (const rec of trackNodes) {
            const cx = mapX(rec.date);
            if (Math.abs(cx - prevX) < 26) {
              staggerIdx = (staggerIdx + 1) % offsets.length;
            } else {
              staggerIdx = 0;
            }
            prevX = cx;
            const cy = st.centerY + offsets[staggerIdx];
            const isSelected = rec._uid === selectedNodeUid;
            const isVerified = rec.review === "verified";

            const selectThisNode = () => selectMilestone(rec);

            const nodeGroup = svgEl("g", {
              className: "p3-svg-node",
              "data-track": rec.basis,
              "data-review": rec.review,
              "data-selected": isSelected ? "true" : "false",
              tabindex: "0",
              role: "button",
              "aria-label": `${rec.date}, ${BASIS_LABELS[rec.basis]}: ${rec.milestone} (${isVerified ? "Source verified" : "Pending review"})`,
              style: "cursor:pointer",
              onClick: selectThisNode,
              onKeydown: (ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  selectThisNode();
                }
              },
            });

            // Generous transparent hit circle so clustered nodes remain easy to click.
            nodeGroup.appendChild(svgEl("circle", {
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 13,
              fill: "transparent",
            }));

            if (isSelected) {
              nodeGroup.appendChild(svgEl("circle", {
                cx: cx.toFixed(1),
                cy: cy.toFixed(1),
                r: 12,
                fill: "none",
                stroke: "#11634f",
                "stroke-width": 2.2,
              }));
            }

            nodeGroup.appendChild(svgEl("circle", {
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 8,
              fill: isVerified ? st.nodeFill : "#ffffff",
              stroke: st.nodeStroke,
              "stroke-width": isVerified ? 2 : 2.2,
              "stroke-dasharray": isVerified ? "none" : "3 2",
            }));

            if (isVerified) {
              nodeGroup.appendChild(svgEl("circle", {
                cx: cx.toFixed(1),
                cy: cy.toFixed(1),
                r: 2.5,
                fill: "#ffffff",
              }));
            }

            const labelBelow = offsets[staggerIdx] > 0;
            nodeGroup.appendChild(svgEl("text", {
              x: cx.toFixed(1),
              y: (labelBelow ? cy + 20 : cy - 13).toFixed(1),
              "text-anchor": "middle",
              fill: "#263b36",
              "font-size": 9.5,
              "font-family": "var(--mono, monospace)",
            }, rec.date.slice(5)));

            svg.appendChild(nodeGroup);
          }
        }

        return svg;
      }

      function selectMilestone(record) {
        selectedNodeUid = record._uid;
        render();
        root.querySelector(".p3-node-inspector")?.focus?.();
      }

      function toggleReview(uidToToggle) {
        const target = records.find((r) => r._uid === uidToToggle);
        if (!target) return;
        target.review = target.review === "verified" ? "pending" : "verified";
        if (isFictional) modifiedDemo = true;
        saveIfPersistent();
        statusMessage = `Marked "${target.milestone}" as ${target.review === "verified" ? "Source verified" : "Pending review"}.`;
        render();
      }

      function removeMilestone(uidToRemove) {
        const idx = records.findIndex((r) => r._uid === uidToRemove);
        if (idx === -1) return;
        const [removed] = records.splice(idx, 1);
        if (isFictional) modifiedDemo = true;
        saveIfPersistent();
        syncSelections();
        statusMessage = `Removed milestone "${removed.milestone}".`;
        render();
      }

      function render() {
        if (unmounted) return;
        syncSelections();

        const { ui, uid } = currentCtx;
        const { el, badge } = ui;
        const models = getSortedModelNames();
        const modelRows = sortRecordsChrono(records.filter((r) => r.model === selectedModel));
        const selectedNode = modelRows.find((r) => r._uid === selectedNodeUid) || modelRows[0] || null;

        const firstObs = modelRows.find((r) => r.basis === "observation") || null;
        const firstRelease = modelRows.find((r) => r.basis === "release") || null;
        const verifiedCount = modelRows.filter((r) => r.review === "verified").length;
        const obsCount = modelRows.filter((r) => r.basis === "observation").length;
        const wfCount = modelRows.filter((r) => r.basis === "workflow").length;
        const relCount = modelRows.filter((r) => r.basis === "release").length;

        const obsToReleaseText = firstObs && firstRelease
          ? `${diffDaysUtc(firstObs.date, firstRelease.date)} days`
          : "Not documented";
        const obsToReleaseSub = firstObs && firstRelease
          ? `${firstObs.date} → ${firstRelease.date}`
          : firstObs
            ? `First lab observation ${firstObs.date} · release not documented`
            : "First lab observation or release not documented";

        const hasDatedPair = modelRows.length >= 2;
        const totalSpanText = hasDatedPair
          ? `${diffDaysUtc(modelRows[0].date, modelRows[modelRows.length - 1].date)} days`
          : "Not documented";
        const totalSpanSub = hasDatedPair
          ? `${modelRows[0].date} → ${modelRows[modelRows.length - 1].date}`
          : "Requires two dated events";

        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("h2", { className: "p3-panel-title" }, "Model timeline & evidence"),
            el("p", { className: "p3-panel-subtitle" },
              "Select a milestone to inspect its date, source, and verification."
            )
          ),
          el("div", { className: "p3-mode-switch", role: "group", "aria-label": "Timeline view mode" },
            el("button", {
              type: "button",
              className: "p3-mode-btn",
              "aria-pressed": String(activeMode === "svg-axis"),
              onClick: () => {
                activeMode = "svg-axis";
                render();
                root.querySelector('.p3-mode-btn[aria-pressed="true"]')?.focus?.();
              },
            }, "SVG Multi-Track Axis"),
            el("button", {
              type: "button",
              className: "p3-mode-btn",
              "aria-pressed": String(activeMode === "audit-list"),
              onClick: () => {
                activeMode = "audit-list";
                render();
                root.querySelector('.p3-mode-btn[aria-pressed="true"]')?.focus?.();
              },
            }, "Chronological Audit List")
          )
        );

        const bannerText = isFictional
          ? "Dates and sources are examples."
          : "Local private timeline loaded — edits remain in this browser only";

        const showResetBtn = !isFictional || modifiedDemo;
        const banner = el("div", {
          className: `p3-demo-banner${isFictional ? " is-fictional" : " is-private"}`,
          dataset: { fictionalCohortBanner: isFictional ? "true" : "false" },
        },
        el("div", { className: "p3-demo-banner-copy" },
          badge(isFictional ? "Fictional illustrative cohort" : "Local Private Timeline", isFictional ? "warning" : "info"),
          el("strong", null, bannerText)
        ),
        showResetBtn ? el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => {
            isFictional = true;
            modifiedDemo = false;
            records = cloneDemoRecords();
            selectedModel = records[0].model;
            selectedNodeUid = records[0]._uid;
            saveIfPersistent();
            statusMessage = "Reset timeline to the 3 fictional illustrative demo models.";
            render();
          },
        }, "Reset to Fictional Demo") : null);

        const fileInputId = uid("timeline-import-file");
        const fileInput = el("input", {
          id: fileInputId,
          type: "file",
          accept: ".json,application/json",
          hidden: true,
          "aria-label": "Import cme.timeline.v1 JSON file",
          onChange: async () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            const token = ++importSeq;
            try {
              if (file.size > MAX_IMPORT_BYTES) {
                throw new Error("Timeline JSON must be 4 MiB or smaller.");
              }
              const parsed = JSON.parse(await file.text());
              if (!parsed || parsed.schema !== TIMELINE_SCHEMA || !Array.isArray(parsed.records)) {
                throw new Error("Invalid file: expected schema 'cme.timeline.v1' with a records array.");
              }
              if (parsed.records.length > MAX_IMPORT_RECORDS) {
                throw new Error(`Timeline file exceeds limit of ${MAX_IMPORT_RECORDS} records.`);
              }
              const imported = parsed.records.map((r) => attachUid(validateRecord(r)));
              if (unmounted || token !== importSeq) return;
              records = imported;
              isFictional = false;
              modifiedDemo = false;
              selectedModel = records.length ? records[0].model : "";
              selectedNodeUid = records.length ? records[0]._uid : "";
              saveIfPersistent();
              statusMessage = `Loaded ${imported.length} milestone${imported.length === 1 ? "" : "s"} across ${getSortedModelNames().length} model(s) locally.`;
              render();
            } catch (err) {
              if (!unmounted && token === importSeq) {
                statusMessage = `Import rejected: ${err?.message || String(err)}`;
                render();
              }
            }
          },
        });

        const modelSelectId = uid("model-select");
        const modelSelect = el("select", {
          id: modelSelectId,
          disabled: !models.length,
          onChange: (ev) => {
            selectedModel = ev.target.value;
            draftModel = selectedModel;
            syncSelections();
            render();
            root.querySelector(".p3-model-status-group select")?.focus?.();
          },
        },
        ...(models.length
          ? models.map((m) => {
            const mRows = records.filter((r) => r.model === m);
            const st = inferModelStatus(mRows);
            return el("option", { value: m, selected: m === selectedModel }, `${m} · ${st} (${mRows.length} events)`);
          })
          : [el("option", { value: "" }, "No models loaded")]));
        if (models.length) modelSelect.value = selectedModel;

        const currentModelStatus = modelRows.length ? inferModelStatus(modelRows) : "Not documented";

        const toolbar = el("div", { className: "p3-timeline-toolbar", dataset: { modelStatus: currentModelStatus } },
          el("div", { className: "p3-control-group p3-model-status-group" },
            el("label", { htmlFor: modelSelectId, className: "p3-control-label" }, "Research model"),
            modelSelect,
            el("div", { className: "p3-model-status-readout" },
              el("strong", { className: "p3-selected-model-id" }, selectedModel || "Not documented"),
              badge(currentModelStatus, statusTone(currentModelStatus)),
              el("span", { className: "p3-model-event-count p3-num", style: { fontVariantNumeric: "tabular-nums" } },
                `${modelRows.length} event${modelRows.length === 1 ? "" : "s"}`
              )
            )
          ),
          el("div", { className: "p3-timeline-io" },
            fileInput,
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => {
                fileInput.value = "";
                fileInput.click();
              },
            }, "Import JSON"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              disabled: !records.length,
              onClick: () => {
                const payload = JSON.stringify({
                  schema: TIMELINE_SCHEMA,
                  exportedAt: new Date().toISOString(),
                  cohortType: isFictional ? "fictional-demo" : "local-private",
                  records: records.map(stripUid),
                }, null, 2);
                ui.downloadText("cme-timeline.json", payload, "application/json;charset=utf-8");
                statusMessage = `Exported ${records.length} milestones as ${TIMELINE_SCHEMA}.`;
                render();
              },
            }, "Export JSON")
          )
        );

        const deltaStrip = el("div", {
          className: "p3-delta-strip",
          "aria-label": "Recorded timeline summary",
        },
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "First recorded lab observation to public release"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, obsToReleaseText),
          el("span", { className: "p3-kpi-sub p3-num", style: { fontVariantNumeric: "tabular-nums" } }, obsToReleaseSub)
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "Earliest recorded event to latest recorded event"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, totalSpanText),
          el("span", { className: "p3-kpi-sub p3-num", style: { fontVariantNumeric: "tabular-nums" } }, totalSpanSub)
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "Separate record tracks"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, `Lab ${obsCount} · Workflow ${wfCount} · Release ${relCount}`),
          el("span", { className: "p3-kpi-sub" }, "A ticket date does not prove when growth was observed")
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "Verification status"),
          el("strong", { className: "p3-kpi-value p3-num", style: { fontVariantNumeric: "tabular-nums" } }, `${verifiedCount} of ${modelRows.length} source verified`),
          el("span", { className: "p3-kpi-sub" }, modelRows.length - verifiedCount === 0 ? "All milestones verified" : `${modelRows.length - verifiedCount} pending review`)
        ));

        let inspector;
        if (selectedNode) {
          const isVerified = selectedNode.review === "verified";
          const sourceText = selectedNode.source && selectedNode.source.trim()
            ? selectedNode.source.trim()
            : "Not documented";
          const dateText = selectedNode.date || "Not documented";
          const basisText = BASIS_LABELS[selectedNode.basis] || "Not documented";
          let intervalText = "Not documented";
          if (firstObs) {
            if (selectedNode._uid === firstObs._uid) {
              intervalText = `First recorded lab observation (${firstObs.date})`;
            } else if (selectedNode.date === firstObs.date) {
              intervalText = `Same recorded date as first lab observation (${firstObs.date})`;
            } else {
              intervalText = `${formatSignedDays(diffDaysUtc(firstObs.date, selectedNode.date))} from first lab observation (${firstObs.date}) to this event (${selectedNode.date})`;
            }
          }

          inspector = el("aside", {
            className: "p3-node-inspector",
            tabIndex: -1,
            "aria-label": "Selected milestone evidence",
          },
          el("div", { className: "p3-inspector-kicker-row" },
            el("span", { className: "p3-inspector-kicker" }, "Milestone evidence"),
            badge(isVerified ? "Source verified" : "Pending review", isVerified ? "verified" : "warning")
          ),
          el("h3", { className: "p3-inspector-title" }, selectedNode.milestone || "Not documented"),
          el("dl", { className: "p3-evidence-dl" },
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Recorded date"),
              el("dd", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, dateText)
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Record type"),
              el("dd", null,
                badge(basisText, selectedNode.basis === "observation" ? "verified" : selectedNode.basis === "workflow" ? "info" : "warning"),
                selectedNode.basis === "workflow"
                  ? el("span", { className: "p3-inspector-caveat" }, "Workflow record only — does not prove when lab growth was observed.")
                  : null
              )
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Evidence source"),
              el("dd", null, sourceText)
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Verification"),
              el("dd", null, isVerified ? "Source verified" : "Pending review")
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Endpoint interval"),
              el("dd", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, intervalText)
            )
          ),
          el("div", { className: "p3-inspector-actions" },
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => toggleReview(selectedNode._uid),
            }, isVerified ? "Mark pending review" : "Mark source verified"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => removeMilestone(selectedNode._uid),
            }, "Remove milestone")
          ));
        } else {
          inspector = el("aside", {
            className: "p3-node-inspector is-empty",
            "aria-label": "Selected milestone evidence",
          },
          el("h3", { className: "p3-inspector-title" }, "Milestone evidence"),
          el("p", null, "Not documented. Select a milestone on the timeline or add one below to inspect its date, source, and verification status."));
        }

        let viewSection;
        if (activeMode === "audit-list") {
          const trackLegend = el("div", { className: "p3-track-legend" },
            el("span", { className: "p3-track-pill", dataset: { track: "observation" } }, `Lab observation (${obsCount})`),
            el("span", { className: "p3-track-pill", dataset: { track: "workflow" } }, `Workflow record (${wfCount})`),
            el("span", { className: "p3-track-pill", dataset: { track: "release" } }, `Public release (${relCount})`)
          );

          const auditList = el("ol", { className: "p3-audit-list" },
            ...(modelRows.length
              ? modelRows.map((rec) => {
                const isVerified = rec.review === "verified";
                const isSelected = Boolean(selectedNode && rec._uid === selectedNode._uid);
                const deltaFromObs = firstObs
                  ? `${formatSignedDays(diffDaysUtc(firstObs.date, rec.date))} from 1st lab obs (${firstObs.date})`
                  : "Interval not documented";
                return el("li", {
                  className: "p3-audit-item",
                  dataset: { track: rec.basis, review: rec.review, selected: isSelected ? "true" : "false" },
                },
                el("div", { className: "p3-audit-item-head" },
                  el("div", { className: "p3-audit-meta" },
                    el("time", { className: "p3-num", dateTime: rec.date, style: { fontVariantNumeric: "tabular-nums" } }, rec.date),
                    badge(BASIS_LABELS[rec.basis], rec.basis === "observation" ? "verified" : rec.basis === "workflow" ? "info" : "warning"),
                    el("span", { className: "p3-delta-chip p3-num", style: { fontVariantNumeric: "tabular-nums" } }, deltaFromObs)
                  ),
                  el("div", { className: "p3-audit-review" },
                    badge(isVerified ? "Source verified" : "Pending review", isVerified ? "verified" : "warning")
                  )
                ),
                el("h3", { className: "p3-audit-milestone" }, rec.milestone),
                el("p", { className: "p3-audit-source" }, `Source: ${rec.source || "Not documented"}`),
                el("div", { className: "p3-audit-actions" },
                  el("button", {
                    type: "button",
                    className: `cme-btn ${isSelected ? "cme-btn-primary" : "cme-btn-secondary"}`,
                    "aria-pressed": String(isSelected),
                    onClick: () => selectMilestone(rec),
                  }, isSelected ? "Viewing evidence" : "View evidence"),
                  el("button", {
                    type: "button",
                    className: "cme-btn cme-btn-secondary",
                    onClick: () => toggleReview(rec._uid),
                  }, isVerified ? "Mark pending review" : "Mark source verified")
                ));
              })
              : [el("li", { className: "p3-empty-note" }, "No milestones recorded for this model yet.")])
          );

          const listPane = el("div", { className: "p3-timeline-main" }, trackLegend, auditList);
          viewSection = el("div", { className: "p3-audit-section p3-timeline-workspace" }, listPane, inspector);
        } else {
          const svgElNode = buildTimelineSvg(modelRows, firstObs, firstRelease, ui);
          const svgWrap = el("div", { className: "p3-svg-wrap" }, svgElNode);

          const quickSelect = modelRows.length
            ? el("div", { className: "p3-milestone-picker", role: "group", "aria-label": "Select a milestone to view evidence" },
              el("span", { className: "p3-picker-label" }, "View milestone evidence:"),
              ...modelRows.map((rec) => {
                const isSelected = Boolean(selectedNode && rec._uid === selectedNode._uid);
                return el("button", {
                  type: "button",
                  className: `p3-milestone-chip${isSelected ? " is-selected" : ""}`,
                  "aria-pressed": String(isSelected),
                  dataset: { track: rec.basis },
                  onClick: () => selectMilestone(rec),
                },
                el("span", { className: "p3-num", style: { fontVariantNumeric: "tabular-nums" } }, rec.date),
                el("span", null, rec.milestone));
              })
            )
            : null;

          const svgPane = el("div", { className: "p3-timeline-main" }, svgWrap, quickSelect);
          viewSection = el("div", { className: "p3-svg-section p3-timeline-workspace" }, svgPane, inspector);
        }

        const fModelId = uid("form-model");
        const fDateId = uid("form-date");
        const fBasisId = uid("form-basis");
        const fMilestoneId = uid("form-milestone");
        const fSourceId = uid("form-source");

        const modelInput = el("input", {
          id: fModelId,
          name: "model",
          type: "text",
          maxLength: 100,
          required: true,
          value: draftModel || selectedModel || "",
          placeholder: "e.g. DEMO-EWING-01",
          autocomplete: "off",
          onInput: (ev) => { draftModel = ev.target.value; },
        });
        const dateInput = el("input", {
          id: fDateId,
          name: "date",
          type: "date",
          required: true,
          value: draftDate,
          onInput: (ev) => { draftDate = ev.target.value; },
        });
        const basisSelect = el("select", {
          id: fBasisId,
          name: "basis",
          value: draftBasis,
          onChange: (ev) => { draftBasis = ev.target.value; },
        },
        el("option", { value: "observation", selected: draftBasis === "observation" }, "Lab observation"),
        el("option", { value: "workflow", selected: draftBasis === "workflow" }, "Workflow record"),
        el("option", { value: "release", selected: draftBasis === "release" }, "Public release")
        );
        basisSelect.value = draftBasis;
        const milestoneInput = el("input", {
          id: fMilestoneId,
          name: "milestone",
          type: "text",
          maxLength: 200,
          required: true,
          value: draftMilestone,
          placeholder: "e.g. Passage P12 QC verified",
          onInput: (ev) => { draftMilestone = ev.target.value; },
        });
        const sourceInput = el("input", {
          id: fSourceId,
          name: "source",
          type: "text",
          maxLength: 300,
          required: true,
          value: draftSource,
          placeholder: "e.g. Notebook p. 42 or Release v26Q1",
          onInput: (ev) => { draftSource = ev.target.value; },
        });

        const form = el("form", {
          className: "p3-timeline-form",
          onSubmit: (ev) => {
            ev.preventDefault();
            draftModel = modelInput.value;
            draftDate = dateInput.value;
            draftBasis = basisSelect.value;
            draftMilestone = milestoneInput.value;
            draftSource = sourceInput.value;
            try {
              const clean = validateRecord({
                model: draftModel,
                date: draftDate,
                basis: draftBasis,
                milestone: draftMilestone,
                source: draftSource,
                review: "pending",
              });
              const created = attachUid(clean);
              records.push(created);
              if (isFictional) modifiedDemo = true;
              selectedModel = created.model;
              selectedNodeUid = created._uid;
              draftModel = created.model;
              draftDate = "";
              draftMilestone = "";
              draftSource = "";
              saveIfPersistent();
              statusMessage = `Added milestone "${created.milestone}" to ${created.model} as Pending review.`;
              render();
            } catch (err) {
              statusMessage = err?.message || String(err);
              render();
            }
          },
        },
        el("h3", { className: "p3-form-title" }, "Record a milestone (local browser session)"),
        el("div", { className: "p3-form-grid" },
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fModelId }, "Model or attempt ID"),
            modelInput
          ),
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fDateId }, "Date (YYYY-MM-DD)"),
            dateInput
          ),
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fBasisId }, "Timeline track"),
            basisSelect
          ),
          el("div", { className: "p3-form-field is-wide" },
            el("label", { htmlFor: fMilestoneId }, "Milestone"),
            milestoneInput
          ),
          el("div", { className: "p3-form-field is-wide" },
            el("label", { htmlFor: fSourceId }, "Evidence source"),
            sourceInput
          )
        ),
        el("div", { className: "p3-form-actions" },
          el("button", { type: "submit", className: "cme-btn cme-btn-primary" }, "Add milestone")
        ));

        const statusNode = el("p", {
          className: "p3-status-msg",
          role: "status",
          "aria-live": "polite",
        }, statusMessage || (currentCtx.sandbox
          ? "Sandbox preview active (browser storage disabled during QC)."
          : "Timeline changes save locally in this browser; export JSON to archive or share."));

        root.replaceChildren(toolbar, header, banner, viewSection, deltaStrip, statusNode, form);
      }

      render();

      return {
        update(nextCtx) {
          currentCtx = nextCtx;
          const nextExternalVariant = nextCtx.variant || "svg-axis";
          if (nextExternalVariant !== externalVariant) {
            externalVariant = nextExternalVariant;
            activeMode = nextExternalVariant;
          }
          render();
        },
        unmount() {
          unmounted = true;
          importSeq++;
          container.replaceChildren();
        },
      };
    },

    validate({ variant, host }) {
      const panel = host?.querySelector(".p3-timeline-panel");
      if (!panel) {
        return { ok: false, reason: "Missing .p3-timeline-panel root element." };
      }
      const banner = panel.querySelector(".p3-demo-banner");
      if (!banner) {
        return { ok: false, reason: "Missing .p3-demo-banner fictional/local status banner." };
      }
      if (!panel.querySelector(".p3-delta-strip")) {
        return { ok: false, reason: "Missing .p3-delta-strip lead-time cards." };
      }
      if (!panel.querySelector(".p3-timeline-form")) {
        return { ok: false, reason: "Missing .p3-timeline-form milestone entry form." };
      }

      for (const track of TRACK_ORDER) {
        if (!panel.querySelector(`[data-track="${track}"]`)) {
          return { ok: false, reason: `Missing required timeline track '${track}'.` };
        }
      }

      if (variant === "audit-list") {
        const items = panel.querySelectorAll(".p3-audit-list .p3-audit-item");
        if (!items.length) {
          return { ok: false, reason: "Chronological audit list rendered 0 milestone items." };
        }
      } else {
        const svg = panel.querySelector("svg.p3-timeline-svg");
        const nodes = panel.querySelectorAll(".p3-svg-node");
        const inspector = panel.querySelector(".p3-node-inspector");
        if (!svg || !nodes.length || !inspector) {
          return { ok: false, reason: "SVG multi-track timeline missing SVG element, nodes, or inspector." };
        }
      }

      return { ok: true };
    },
  });
})();
