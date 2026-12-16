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

  const BASIS_NOTES = {
    observation: "Something seen in the lab on this date.",
    workflow: "Shows when a task was written down in the lab's paperwork, not when growth was seen.",
    release: "The date the model or its data was made public (a public release).",
  };

  const TRACK_ORDER = ["observation", "workflow", "release"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // Chart geometry in SVG user units; the viewBox is sized so text stays near 1:1 on a laptop or projector.
  const CHART = { width: 640, height: 306, axisLeft: 170, axisRight: 598, axisY: 276 };

  const TRACK_STYLE = {
    observation: { laneTop: 34, laneHeight: 72, centerY: 70, railStroke: "#93C5FD", nodeFill: "#0066CC", nodeStroke: "#0052A3" },
    workflow: { laneTop: 112, laneHeight: 72, centerY: 148, railStroke: "#CBD5E1", nodeFill: "#4B5563", nodeStroke: "#1F2937" },
    release: { laneTop: 190, laneHeight: 72, centerY: 226, railStroke: "#86EFAC", nodeFill: "#16A34A", nodeStroke: "#15803D" },
  };

  const DEMO_COHORT_TEMPLATE = [
    {
      model: "DEMO-EWING-01",
      date: "2025-10-03",
      basis: "workflow",
      milestone: "Tissue sample received and logged (biopsy intake ticket opened, tissue sorted)",
      source: "Fictional lab tracking system (LIMS) intake ticket #T-1042 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-10-14",
      basis: "observation",
      milestone: "First small groups of tumour cells seen sticking to the dish (passage 0, before the first split)",
      source: "Fictional lab notebook p. 18, initial outgrowth (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-11-26",
      basis: "observation",
      milestone: "Cells kept growing steadily after being split 10 times (passage 10)",
      source: "Fictional lab expansion log p. 44 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2025-12-09",
      basis: "workflow",
      milestone: "Identity check (STR DNA fingerprint) and contamination check (mycoplasma) passed",
      source: "Fictional QC workflow ticket #QC-881 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-EWING-01",
      date: "2026-01-19",
      basis: "workflow",
      milestone: "Frozen vials of cells (cryovial bank) lined up to be sent for the 26Q1 screening round",
      source: "Fictional biobank dispatch log #BIO-319 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-EWING-01",
      date: "2026-03-04",
      basis: "release",
      milestone: "Added to the checked catalog and the 26Q1 screening list (public release)",
      source: "Fictional public release manifest v26Q1 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2025-11-12",
      basis: "workflow",
      milestone: "Medulloblastoma (a brain tumour) sample registered in the brain-tumour (neuro-oncology) queue",
      source: "Fictional accession workflow log #ACC-209 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2025-11-24",
      basis: "observation",
      milestone: "First floating balls of cells (neurospheres) formed in NSA growth medium",
      source: "Fictional lab culture log p. 7 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-MB-02",
      date: "2026-01-15",
      basis: "observation",
      milestone: "Cells split for the 4th time (passage 4); they were doubling more slowly",
      source: "Fictional lab culture log p. 29 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-MB-02",
      date: "2026-02-22",
      basis: "workflow",
      milestone: "A check that growth is good enough (growth gate) was scheduled before the cells go for DNA sequencing",
      source: "Fictional workflow ticket #WF-512 (illustrative)",
      review: "pending",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-09-08",
      basis: "workflow",
      milestone: "Rhabdomyosarcoma (a soft-tissue cancer) tumour removed in surgery was registered for a culture attempt",
      source: "Fictional intake ticket #T-0915 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-09-21",
      basis: "observation",
      milestone: "Few cells grew out, mostly fibroblasts (ordinary connective-tissue cells), at passage 1",
      source: "Fictional lab microscopy log p. 11 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-11-04",
      basis: "observation",
      milestone: "Cells stopped dividing (senescence, or growth arrest) at passage 3",
      source: "Fictional lab expansion log p. 33 (illustrative)",
      review: "verified",
    },
    {
      model: "DEMO-RMS-03",
      date: "2025-11-18",
      basis: "workflow",
      milestone: "Attempt terminated (stopped) at the closing review after growth arrest",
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
      throw new Error("Each record needs a record type (track basis): observation, workflow, or release.");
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

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function formatDate(iso, withYear = true) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
    if (!match || !MONTHS[Number(match[2]) - 1]) return String(iso ?? "");
    const base = `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
    return withYear ? `${base}, ${match[1]}` : base;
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

  // Status is read from the records themselves: a public release, or wording that says the attempt ended.
  function inferModelStatus(modelRows) {
    if (modelRows.some((r) => r.basis === "release")) return "Publicly released";
    const stopped = modelRows.some((r) => /\b(terminated|termination|aborted|discontinued|closed out|growth arrest)\b/i.test(`${r.milestone} ${r.source}`));
    return stopped ? "Stopped" : "In progress";
  }

  function modelStatusTone(status) {
    if (status === "Publicly released") return "verified";
    if (status === "Stopped") return "fail";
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
    const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
    if (span <= 0) return [{ ms: minMs, label: formatDate(isoOf(minMs)) }];
    const count = 3;
    const ticks = [];
    for (let i = 0; i <= count; i++) {
      const ms = Math.round(minMs + (span * i) / count);
      const label = formatDate(isoOf(ms));
      if (!ticks.length || ticks[ticks.length - 1].label !== label) ticks.push({ ms, label });
    }
    return ticks;
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: PROTOTYPE_ID,
    title: "Example timeline of one model",
    slot: "primary",

    mount(container, initialCtx) {
      let currentCtx = initialCtx;
      let unmounted = false;
      let importSeq = 0;

      const saved = readLocalState();
      let isFictional = saved ? saved.isFictional : true;
      let modifiedDemo = saved ? saved.modifiedDemo : false;
      let records = saved ? saved.records : cloneDemoRecords();
      let selectedModel = records.length ? records[0].model : "";
      let selectedNodeUid = records.length ? records[0]._uid : "";
      let statusMessage = "";
      let statusTone = "";
      let formMessage = "";
      let formTone = "";
      let formOpen = false;
      let lastRemoved = null;
      let confirmReset = false;
      let pendingFocusKey = "";
      let draftModel = selectedModel;
      let draftDate = "";
      let draftBasis = "observation";
      let draftMilestone = "";
      let draftSource = "";

      const root = initialCtx.ui.el("section", {
        className: "p3-panel p3-timeline-panel",
        "aria-label": "Example timeline of one model",
      });
      container.replaceChildren(root);

      function saveIfPersistent() {
        writeLocalState(isFictional, modifiedDemo, records);
      }

      function setStatus(message, tone = "") {
        statusMessage = message;
        statusTone = tone;
        confirmReset = false;
      }

      function getSortedModelNames() {
        const set = new Set(records.map((r) => r.model));
        return Array.from(set).sort((a, b) => a.localeCompare(b));
      }

      function rowsForSelectedModel() {
        return sortRecordsChrono(records.filter((r) => r.model === selectedModel));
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
        const modelRows = rowsForSelectedModel();
        if (!modelRows.some((r) => r._uid === selectedNodeUid)) {
          selectedNodeUid = modelRows.length ? modelRows[0]._uid : "";
        }
      }

      function milestoneSummary(rec) {
        return `${formatDate(rec.date)}: ${rec.milestone} (${BASIS_LABELS[rec.basis]}, ${rec.review === "verified" ? "source verified" : "pending review"})`;
      }

      function buildTimelineSvg(modelRows, firstObs, firstRelease, ui) {
        const { svgEl } = ui;
        const { width, height, axisLeft, axisRight, axisY } = CHART;
        const axisSpan = axisRight - axisLeft;

        const svg = svgEl("svg", {
          className: "p3-timeline-svg",
          viewBox: `0 0 ${width} ${height}`,
          role: "group",
          "aria-label": selectedModel
            ? `Timeline chart for ${selectedModel}: ${plural(modelRows.length, "milestone", "milestones")} in three rows by record type`
            : "Timeline chart, no model loaded",
        });

        for (const trackKey of TRACK_ORDER) {
          const st = TRACK_STYLE[trackKey];
          const count = modelRows.filter((r) => r.basis === trackKey).length;
          const lane = svgEl("g", { className: "p3-svg-lane", "data-track": trackKey });
          lane.appendChild(svgEl("rect", {
            x: 0.5,
            y: st.laneTop,
            width: width - 1,
            height: st.laneHeight,
            rx: 8,
            fill: "#F9FAFB",
            stroke: "#E5E7EB",
            "stroke-width": 1,
          }));
          lane.appendChild(svgEl("circle", { cx: 16, cy: st.centerY - 8, r: 4.5, fill: st.nodeFill }));
          lane.appendChild(svgEl("text", {
            className: "p3-svg-lane-label",
            x: 27,
            y: st.centerY - 3.5,
            fill: "#111827",
            "font-size": 14,
            "font-weight": 600,
          }, BASIS_LABELS[trackKey]));
          lane.appendChild(svgEl("text", {
            className: "p3-svg-lane-count",
            x: 27,
            y: st.centerY + 14,
            fill: "#4B5563",
            "font-size": 12.5,
          }, count ? plural(count, "milestone", "milestones") : "none recorded"));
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
          stroke: "#9CA3AF",
          "stroke-width": 1.5,
        }));

        if (!modelRows.length) {
          svg.appendChild(svgEl("text", {
            x: (axisLeft + axisRight) / 2,
            y: axisY + 20,
            "text-anchor": "middle",
            fill: "#4B5563",
            "font-size": 12.5,
          }, "No milestones yet. Add one below or import a JSON file."));
          return svg;
        }

        const timestamps = modelRows.map((r) => Date.parse(`${r.date}T00:00:00Z`));
        const minMs = Math.min(...timestamps);
        const maxMs = Math.max(...timestamps);
        const spanMs = maxMs - minMs;
        const xOfMs = (ms) => (spanMs <= 0 ? (axisLeft + axisRight) / 2 : axisLeft + ((ms - minMs) / spanMs) * axisSpan);
        const mapX = (isoDate) => xOfMs(Date.parse(`${isoDate}T00:00:00Z`));

        const ticks = buildAxisTicks(minMs, maxMs);
        ticks.forEach((tick) => {
          const tx = xOfMs(tick.ms);
          svg.appendChild(svgEl("line", {
            x1: tx.toFixed(1),
            y1: axisY,
            x2: tx.toFixed(1),
            y2: axisY + 5,
            stroke: "#9CA3AF",
            "stroke-width": 1.2,
          }));
          svg.appendChild(svgEl("text", {
            className: "p3-svg-tick",
            x: tx.toFixed(1),
            y: axisY + 20,
            "text-anchor": "middle",
            fill: "#4B5563",
            "font-size": 12.5,
          }, tick.label));
        });

        // Bracket: first lab observation to public release when both exist, otherwise the full recorded span.
        const hasLead = Boolean(firstObs && firstRelease);
        const bracketFrom = hasLead ? firstObs : modelRows[0];
        const bracketTo = hasLead ? firstRelease : modelRows[modelRows.length - 1];
        if (bracketFrom && bracketTo && bracketFrom.date !== bracketTo.date) {
          const x1 = mapX(bracketFrom.date);
          const x2 = mapX(bracketTo.date);
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const days = Math.abs(diffDaysUtc(bracketFrom.date, bracketTo.date));
          const labelText = hasLead
            ? `${plural(days, "day", "days")} · first lab observation to public release`
            : `${plural(days, "day", "days")} · first to latest milestone`;
          const pillWidth = Math.min(width - 16, labelText.length * 6.8 + 26);
          const pillX = Math.max(8, Math.min(width - 8 - pillWidth, (leftX + rightX) / 2 - pillWidth / 2));

          const bracketGroup = svgEl("g", { className: "p3-svg-delta-bracket", "data-lead": hasLead ? "true" : "false" });
          bracketGroup.appendChild(svgEl("path", {
            d: `M ${leftX.toFixed(1)} 30 L ${leftX.toFixed(1)} 14 L ${rightX.toFixed(1)} 14 L ${rightX.toFixed(1)} 30`,
            fill: "none",
            stroke: hasLead ? "#0066CC" : "#6B7280",
            "stroke-width": 1.5,
            "stroke-dasharray": "4 3",
          }));
          bracketGroup.appendChild(svgEl("rect", {
            x: pillX.toFixed(1),
            y: 3,
            width: pillWidth.toFixed(1),
            height: 22,
            rx: 11,
            fill: hasLead ? "#EFF6FF" : "#F3F4F6",
            stroke: hasLead ? "#BFDBFE" : "#D1D5DB",
          }));
          bracketGroup.appendChild(svgEl("text", {
            x: (pillX + pillWidth / 2).toFixed(1),
            y: 18,
            "text-anchor": "middle",
            fill: hasLead ? "#0052A3" : "#374151",
            "font-size": 12.5,
            "font-weight": 600,
          }, labelText));
          svg.appendChild(bracketGroup);
        }

        // One dot per milestone. Dots that sit close together on a row are nudged apart vertically.
        for (const trackKey of TRACK_ORDER) {
          const st = TRACK_STYLE[trackKey];
          const trackNodes = modelRows.filter((r) => r.basis === trackKey);
          const offsets = [0, 13, -13];
          let prevX = -999;
          let staggerIdx = 0;

          for (const rec of trackNodes) {
            const cx = mapX(rec.date);
            staggerIdx = Math.abs(cx - prevX) < 46 ? (staggerIdx + 1) % offsets.length : 0;
            prevX = cx;
            const cy = st.centerY + offsets[staggerIdx];
            const isSelected = rec._uid === selectedNodeUid;
            const isVerified = rec.review === "verified";

            const nodeGroup = svgEl("g", {
              className: "p3-svg-node",
              "data-track": rec.basis,
              "data-review": rec.review,
              "data-selected": isSelected ? "true" : "false",
              "data-fk": `node-${rec._uid}`,
              tabindex: "0",
              role: "button",
              "aria-pressed": String(isSelected),
              "aria-label": milestoneSummary(rec),
              onClick: () => selectMilestone(rec),
              onKeydown: (ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  selectMilestone(rec);
                } else if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
                  ev.preventDefault();
                  stepMilestone(ev.key === "ArrowRight" ? 1 : -1, "node");
                }
              },
            });
            nodeGroup.appendChild(svgEl("title", null, milestoneSummary(rec)));

            // Generous transparent hit circle so clustered dots stay easy to click.
            nodeGroup.appendChild(svgEl("circle", {
              className: "p3-svg-node-hit",
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 14,
              fill: "transparent",
            }));
            nodeGroup.appendChild(svgEl("circle", {
              className: "p3-svg-node-ring",
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 12.5,
              fill: "none",
              stroke: "#0066CC",
              "stroke-width": 2.2,
            }));
            nodeGroup.appendChild(svgEl("circle", {
              className: "p3-svg-node-dot",
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 8,
              fill: isVerified ? st.nodeFill : "#FFFFFF",
              stroke: st.nodeStroke,
              "stroke-width": 2.2,
              "stroke-dasharray": isVerified ? null : "3 2",
            }));
            if (isVerified) {
              nodeGroup.appendChild(svgEl("circle", {
                cx: cx.toFixed(1),
                cy: cy.toFixed(1),
                r: 2.5,
                fill: "#FFFFFF",
              }));
            }

            const labelBelow = offsets[staggerIdx] > 0;
            nodeGroup.appendChild(svgEl("text", {
              className: "p3-svg-node-date",
              x: cx.toFixed(1),
              y: (labelBelow ? cy + 25 : cy - 16).toFixed(1),
              "text-anchor": cx > axisRight - 18 ? "end" : cx < axisLeft + 18 ? "start" : "middle",
              dx: cx > axisRight - 18 ? 12 : cx < axisLeft + 18 ? -12 : 0,
              fill: "#1F2937",
              "font-size": 12.5,
              "font-weight": isSelected ? 700 : 500,
            }, formatDate(rec.date, false)));

            svg.appendChild(nodeGroup);
          }
        }

        return svg;
      }

      function revealInspector() {
        const inspector = root.querySelector(".p3-node-inspector");
        const rect = inspector?.getBoundingClientRect?.();
        const viewH = typeof window !== "undefined" ? window.innerHeight : 0;
        if (!rect || !viewH) return;
        if (rect.top < 0 || rect.top > viewH - 120) {
          inspector.scrollIntoView?.({ block: "nearest", behavior: "auto" });
        }
      }

      function selectMilestone(record, focusKey = "") {
        selectedNodeUid = record._uid;
        if (focusKey) pendingFocusKey = focusKey;
        render();
        revealInspector();
      }

      function stepMilestone(delta, origin) {
        const modelRows = rowsForSelectedModel();
        const idx = modelRows.findIndex((r) => r._uid === selectedNodeUid);
        const next = modelRows[idx + delta];
        if (!next) return;
        const key = origin === "node" ? `node-${next._uid}` : origin === "list" ? `item-${next._uid}` : "";
        selectMilestone(next, key);
      }

      function toggleReview(uidToToggle) {
        const target = records.find((r) => r._uid === uidToToggle);
        if (!target) return;
        target.review = target.review === "verified" ? "pending" : "verified";
        if (isFictional) modifiedDemo = true;
        lastRemoved = null;
        saveIfPersistent();
        setStatus(`“${target.milestone}” is now marked ${target.review === "verified" ? "source verified" : "pending review"}.`);
        render();
      }

      function removeMilestone(uidToRemove) {
        const idx = records.findIndex((r) => r._uid === uidToRemove);
        if (idx === -1) return;
        const [removed] = records.splice(idx, 1);
        lastRemoved = { record: removed, index: idx, wasModified: modifiedDemo };
        if (isFictional) modifiedDemo = true;
        saveIfPersistent();
        syncSelections();
        setStatus(`Removed “${removed.milestone}” from ${removed.model}.`);
        pendingFocusKey = "undo";
        render();
      }

      function undoRemove() {
        if (!lastRemoved) return;
        const { record, index, wasModified } = lastRemoved;
        records.splice(Math.min(index, records.length), 0, record);
        modifiedDemo = wasModified;
        lastRemoved = null;
        selectedModel = record.model;
        selectedNodeUid = record._uid;
        draftModel = selectedModel;
        saveIfPersistent();
        setStatus(`Restored “${record.milestone}”.`);
        pendingFocusKey = `item-${record._uid}`;
        render();
      }

      function resetToExample() {
        isFictional = true;
        modifiedDemo = false;
        lastRemoved = null;
        records = cloneDemoRecords();
        selectedModel = records[0].model;
        selectedNodeUid = records[0]._uid;
        draftModel = selectedModel;
        saveIfPersistent();
        setStatus(`Example data restored (${plural(getSortedModelNames().length, "fictional model", "fictional models")}).`);
        pendingFocusKey = "model";
        render();
      }

      function render() {
        if (unmounted) return;
        syncSelections();

        const { ui, uid } = currentCtx;
        const { el, badge } = ui;

        const activeBefore = root.ownerDocument?.activeElement;
        const focusKey = pendingFocusKey
          || (activeBefore && root.contains(activeBefore) ? activeBefore.getAttribute("data-fk") : null);
        pendingFocusKey = "";

        const models = getSortedModelNames();
        const modelRows = rowsForSelectedModel();
        const selectedIdx = Math.max(0, modelRows.findIndex((r) => r._uid === selectedNodeUid));
        const selectedNode = modelRows[selectedIdx] || null;

        const firstObs = modelRows.find((r) => r.basis === "observation") || null;
        const firstRelease = modelRows.find((r) => r.basis === "release") || null;
        const verifiedCount = modelRows.filter((r) => r.review === "verified").length;
        const pendingCount = modelRows.length - verifiedCount;
        const obsCount = modelRows.filter((r) => r.basis === "observation").length;
        const wfCount = modelRows.filter((r) => r.basis === "workflow").length;
        const relCount = modelRows.filter((r) => r.basis === "release").length;

        // ---- Header and data-source banner ---------------------------------------------------
        const header = el("div", { className: "p3-panel-head" },
          el("div", { className: "p3-panel-title-wrap" },
            el("h2", { className: "p3-panel-title" }, "Example timeline of one model"),
            el("p", { className: "p3-panel-subtitle" },
              "A timeline shows what happened, and when, as a lab built one cancer model from patient cells. Follow one model from its first lab observation to public release. Each milestone has a date, a source and a mark showing whether someone has checked that source. The models shown are fictional examples, not real patients or medical advice."
            )
          )
        );

        const showResetBtn = !isFictional || modifiedDemo;
        const bannerText = isFictional
          ? `${modifiedDemo ? "Fictional example models, with your edits. " : "These models are fictional and only show how the timeline works. They are not real patients. "}They are not linked to the catalog or to the model selected in the sidebar.`
          : "This timeline comes from your file or your own entries. It is stored only in this browser.";
        const banner = el("div", {
          className: `p3-demo-banner${isFictional ? " is-fictional" : " is-private"}`,
          dataset: { fictionalCohortBanner: isFictional ? "true" : "false" },
        },
        el("div", { className: "p3-demo-banner-copy" },
          badge(isFictional ? "Example data (fictional)" : "Your timeline", isFictional ? "warning" : "info"),
          el("span", null, bannerText)
        ),
        showResetBtn ? el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          dataset: { fk: "reset" },
          onClick: () => {
            // Private timelines exist only in this browser, so replacing them takes a second press.
            if (!isFictional && !confirmReset) {
              confirmReset = true;
              render();
              return;
            }
            resetToExample();
          },
        }, confirmReset ? "Press again to discard your timeline" : isFictional ? "Undo my edits to the example" : "Replace with example data") : null);

        // ---- Toolbar: model picker, import and export ----------------------------------------
        const fileInput = el("input", {
          type: "file",
          accept: ".json,application/json",
          hidden: true,
          tabindex: "-1",
          "aria-hidden": "true",
          onChange: async () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            const token = ++importSeq;
            try {
              if (file.size > MAX_IMPORT_BYTES) {
                throw new Error("the file is larger than 4 MB.");
              }
              let parsed;
              try {
                parsed = JSON.parse(await file.text());
              } catch {
                throw new Error("the file is not valid JSON (a plain-text data format).");
              }
              if (!parsed || parsed.schema !== TIMELINE_SCHEMA || !Array.isArray(parsed.records)) {
                throw new Error(`this is not a file saved by this timeline’s Export JSON button (expected schema “${TIMELINE_SCHEMA}” with a records list).`);
              }
              if (parsed.records.length > MAX_IMPORT_RECORDS) {
                throw new Error(`the file has more than ${MAX_IMPORT_RECORDS} records.`);
              }
              const imported = parsed.records.map((r) => attachUid(validateRecord(r)));
              if (unmounted || token !== importSeq) return;
              records = imported;
              isFictional = false;
              modifiedDemo = false;
              lastRemoved = null;
              selectedModel = "";
              selectedNodeUid = "";
              draftModel = selectedModel;
              saveIfPersistent();
              setStatus(`Imported ${plural(imported.length, "milestone", "milestones")} for ${plural(getSortedModelNames().length, "model", "models")} from ${file.name}.`);
              render();
            } catch (err) {
              if (!unmounted && token === importSeq) {
                setStatus(`Nothing was imported: ${err?.message || String(err)}`, "fail");
                render();
              }
            }
          },
        });

        const modelSelectId = uid("model-select");
        const modelSelect = el("select", {
          id: modelSelectId,
          disabled: !models.length,
          dataset: { fk: "model" },
          onChange: (ev) => {
            selectedModel = ev.target.value;
            selectedNodeUid = "";
            draftModel = selectedModel;
            lastRemoved = null;
            setStatus("");
            render();
          },
        },
        ...(models.length
          ? models.map((m) => {
            const mRows = records.filter((r) => r.model === m);
            return el("option", { value: m, selected: m === selectedModel },
              `${m} · ${inferModelStatus(mRows)} · ${plural(mRows.length, "milestone", "milestones")}`);
          })
          : [el("option", { value: "" }, "No models loaded")]));
        if (models.length) modelSelect.value = selectedModel;

        const currentModelStatus = modelRows.length ? inferModelStatus(modelRows) : "";
        const statusTitles = {
          "Publicly released": "This model has a public release milestone: its data was made public.",
          Stopped: "A milestone says the attempt was terminated (stopped) or growth stopped, and there is no public release.",
          "In progress": "No public release and no milestone saying the attempt ended.",
        };
        const statusBadge = currentModelStatus ? badge(currentModelStatus, modelStatusTone(currentModelStatus)) : null;
        statusBadge?.setAttribute("title", statusTitles[currentModelStatus]);

        const toolbar = el("div", { className: "p3-timeline-toolbar", dataset: { modelStatus: currentModelStatus || "none" } },
          el("div", { className: "p3-control-group p3-model-status-group" },
            el("label", { htmlFor: modelSelectId, className: "p3-control-label" }, "Model"),
            modelSelect,
            statusBadge
          ),
          el("div", { className: "p3-timeline-io" },
            fileInput,
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { fk: "import" },
              title: "Replace this timeline with a JSON file (a plain-text data file) in the format that Export JSON saves",
              onClick: () => {
                fileInput.value = "";
                fileInput.click();
              },
            }, "Import JSON…"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { fk: "export" },
              disabled: !records.length,
              title: "Download every model and milestone in this timeline as one JSON file (a plain-text data file)",
              onClick: () => {
                const payload = JSON.stringify({
                  schema: TIMELINE_SCHEMA,
                  exportedAt: new Date().toISOString(),
                  cohortType: isFictional ? "fictional-demo" : "local-private",
                  records: records.map(stripUid),
                }, null, 2);
                const ok = ui.downloadText("cme-timeline.json", payload, "application/json;charset=utf-8");
                setStatus(ok === false
                  ? "This browser could not start the download."
                  : `Exported ${plural(records.length, "milestone", "milestones")} for ${plural(models.length, "model", "models")} to cme-timeline.json.`);
                render();
              },
            }, "Export JSON")
          )
        );

        const statusNode = el("p", {
          className: "p3-status-msg",
          role: "status",
          "aria-live": "polite",
          dataset: { tone: statusMessage ? (statusTone || "info") : undefined },
        },
        el("span", null, statusMessage
          || "Changes are saved in this browser only. Export JSON to keep or share a copy; Import JSON replaces the timeline with such a file."),
        statusMessage && lastRemoved
          ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p3-chip-btn",
            dataset: { fk: "undo" },
            onClick: undoRemove,
          }, "Undo")
          : null);

        // ---- Summary strip -------------------------------------------------------------------
        const leadDays = firstObs && firstRelease ? diffDaysUtc(firstObs.date, firstRelease.date) : null;
        const hasDatedPair = modelRows.length >= 2;
        const spanDays = hasDatedPair ? diffDaysUtc(modelRows[0].date, modelRows[modelRows.length - 1].date) : null;

        const deltaStrip = el("div", {
          className: "p3-delta-strip",
          role: "group",
          "aria-label": `Timeline summary for ${selectedModel || "no model"}`,
        },
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "First lab observation to public release"),
          el("strong", { className: "p3-kpi-value p3-num" }, leadDays === null ? "—" : plural(leadDays, "day", "days")),
          el("span", { className: "p3-kpi-sub p3-num" },
            leadDays !== null
              ? `${formatDate(firstObs.date)} → ${formatDate(firstRelease.date)}`
              : firstObs
                ? "No public release recorded"
                : firstRelease ? "No lab observation recorded" : "Needs one lab observation and one public release")
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "First to latest milestone"),
          el("strong", { className: "p3-kpi-value p3-num" }, spanDays === null ? "—" : plural(spanDays, "day", "days")),
          el("span", { className: "p3-kpi-sub p3-num" },
            hasDatedPair
              ? `${formatDate(modelRows[0].date)} → ${formatDate(modelRows[modelRows.length - 1].date)}`
              : "Needs at least two milestones")
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "Milestones"),
          el("strong", { className: "p3-kpi-value p3-num" }, String(modelRows.length)),
          el("span", { className: "p3-kpi-sub p3-num" }, `${plural(obsCount, "lab observation", "lab observations")} · ${plural(wfCount, "workflow record", "workflow records")} · ${plural(relCount, "release", "releases")}`)
        ),
        el("div", { className: "p3-delta-card" },
          el("span", { className: "p3-kpi-label" }, "Sources verified"),
          el("strong", { className: "p3-kpi-value p3-num" }, modelRows.length ? `${verifiedCount} of ${modelRows.length}` : "—"),
          el("span", { className: "p3-kpi-sub p3-num" },
            !modelRows.length ? "No milestones yet" : pendingCount === 0 ? "None pending review" : `${pendingCount} pending review`)
        ));

        // ---- Chart, legend and milestone list ------------------------------------------------
        const svgWrap = el("div", {
          className: "p3-svg-wrap",
          tabindex: "0",
          role: "region",
          "aria-label": "Timeline chart, scrolls sideways on small screens",
        }, buildTimelineSvg(modelRows, firstObs, firstRelease, ui));

        const legend = el("div", { className: "p3-chart-legend" },
          el("span", { className: "p3-legend-item" },
            el("i", { className: "p3-legend-dot", dataset: { review: "verified" }, "aria-hidden": "true" }), "Source verified"),
          el("span", { className: "p3-legend-item" },
            el("i", { className: "p3-legend-dot", dataset: { review: "pending" }, "aria-hidden": "true" }), "Pending review"),
          el("span", { className: "p3-legend-item" },
            el("i", { className: "p3-legend-dot", dataset: { review: "selected" }, "aria-hidden": "true" }), "Selected"),
          el("span", { className: "p3-legend-hint" }, "Select a dot or a row below for details. Filled dots are checked; dashed empty dots are not checked yet."),
          el("span", { className: "p3-legend-hint p3-keyboard-hint" }, "Keyboard: ← and → step through the dots."),
          el("span", { className: "p3-legend-hint p3-scroll-hint" }, "Swipe the chart sideways to see every date.")
        );

        const milestoneList = modelRows.length
          ? el("div", { className: "p3-milestone-picker" },
            el("h3", { className: "p3-picker-label" }, `Milestones in date order (${modelRows.length})`),
            el("ol", { className: "p3-milestone-list" },
              ...modelRows.map((rec) => {
                const isSelected = Boolean(selectedNode && rec._uid === selectedNode._uid);
                return el("li", null,
                  el("button", {
                    type: "button",
                    className: `p3-milestone-chip${isSelected ? " is-selected" : ""}`,
                    "aria-current": isSelected ? "true" : null,
                    dataset: { track: rec.basis, review: rec.review, fk: `item-${rec._uid}` },
                    onClick: () => selectMilestone(rec),
                  },
                  el("i", { className: "p3-track-dot", dataset: { track: rec.basis, review: rec.review }, "aria-hidden": "true" }),
                  el("span", { className: "p3-milestone-date p3-num" }, formatDate(rec.date)),
                  el("span", { className: "p3-milestone-text" }, rec.milestone),
                  el("span", { className: "p3-milestone-meta" },
                    `${BASIS_LABELS[rec.basis]}${rec.review === "verified" ? "" : " · pending review"}`)
                  ));
              })
            )
          )
          : null;

        const trackNote = el("p", { className: "p3-track-note" },
          "The three record types are kept on separate rows because they answer different questions: a workflow ticket date does not show when growth was seen in the lab. “Passage” (P) means cells were split into fresh dishes; passage 4 means the 4th split.");

        // ---- Inspector -----------------------------------------------------------------------
        let inspector;
        if (selectedNode) {
          const isVerified = selectedNode.review === "verified";
          let timingText = "No lab observation is recorded for this model.";
          if (firstObs) {
            const delta = diffDaysUtc(firstObs.date, selectedNode.date);
            if (selectedNode._uid === firstObs._uid) timingText = "This is the first lab observation.";
            else if (delta === 0) timingText = `Same day as the first lab observation (${formatDate(firstObs.date)}).`;
            else timingText = `${plural(Math.abs(delta), "day", "days")} ${delta > 0 ? "after" : "before"} the first lab observation (${formatDate(firstObs.date)}).`;
          }

          inspector = el("aside", {
            className: "p3-node-inspector",
            "aria-label": "Selected milestone",
            "aria-live": "polite",
          },
          el("div", { className: "p3-inspector-kicker-row" },
            el("span", { className: "p3-inspector-kicker p3-num" }, `Milestone ${selectedIdx + 1} of ${modelRows.length}`),
            el("div", { className: "p3-inspector-nav" },
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary p3-nav-btn",
                "aria-label": "Previous milestone",
                dataset: { fk: "prev" },
                disabled: selectedIdx === 0,
                onClick: () => stepMilestone(-1, ""),
              }, "←"),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary p3-nav-btn",
                "aria-label": "Next milestone",
                dataset: { fk: "next" },
                disabled: selectedIdx >= modelRows.length - 1,
                onClick: () => stepMilestone(1, ""),
              }, "→")
            )
          ),
          el("h3", { className: "p3-inspector-title" }, selectedNode.milestone),
          el("dl", { className: "p3-evidence-dl" },
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Date"),
              el("dd", { className: "p3-num" }, formatDate(selectedNode.date))
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Record type"),
              el("dd", null,
                el("span", { className: "p3-track-tag" },
                  el("i", { className: "p3-track-dot", dataset: { track: selectedNode.basis, review: "verified" }, "aria-hidden": "true" }),
                  BASIS_LABELS[selectedNode.basis]),
                el("span", { className: "p3-inspector-caveat" }, BASIS_NOTES[selectedNode.basis])
              )
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Source"),
              el("dd", null, selectedNode.source)
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Source check"),
              el("dd", null,
                badge(isVerified ? "Source verified" : "Pending review", isVerified ? "verified" : "warning"),
                el("span", { className: "p3-inspector-caveat" },
                  isVerified ? "Someone has checked this entry against its source (verified)." : "Nobody has checked this entry against its source yet (pending review).")
              )
            ),
            el("div", { className: "p3-evidence-row" },
              el("dt", null, "Timing"),
              el("dd", { className: "p3-num" }, timingText)
            )
          ),
          el("div", { className: "p3-inspector-actions" },
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              dataset: { fk: "toggle-review" },
              onClick: () => toggleReview(selectedNode._uid),
            }, isVerified ? "Mark as pending review" : "Mark as source verified"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p3-danger-btn",
              dataset: { fk: "remove" },
              onClick: () => removeMilestone(selectedNode._uid),
            }, "Remove")
          ));
        } else {
          inspector = el("aside", {
            className: "p3-node-inspector is-empty",
            "aria-label": "Selected milestone",
          },
          el("h3", { className: "p3-inspector-title" }, "No milestone selected"),
          el("p", null, models.length
            ? "This model has no milestones yet. Add one below."
            : "The timeline is empty. Add a milestone below, import a JSON file, or restore the fictional example data."),
          !models.length
            ? el("div", { className: "p3-inspector-actions" },
              el("button", { type: "button", className: "cme-btn cme-btn-secondary", dataset: { fk: "reset-empty" }, onClick: resetToExample },
                "Restore example data"))
            : null);
        }

        const svgPane = el("div", { className: "p3-timeline-main" }, svgWrap, legend, milestoneList, trackNote);
        const viewSection = el("div", { className: "p3-svg-section p3-timeline-workspace" }, svgPane, inspector);

        // ---- Add-a-milestone form ------------------------------------------------------------
        const fModelId = uid("form-model");
        const fModelListId = uid("form-model-list");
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
          list: fModelListId,
          dataset: { fk: "f-model" },
          onInput: (ev) => { draftModel = ev.target.value; },
        });
        const dateInput = el("input", {
          id: fDateId,
          name: "date",
          type: "date",
          required: true,
          value: draftDate,
          dataset: { fk: "f-date" },
          onInput: (ev) => { draftDate = ev.target.value; },
        });
        const basisSelect = el("select", {
          id: fBasisId,
          name: "basis",
          dataset: { fk: "f-basis" },
          onChange: (ev) => { draftBasis = ev.target.value; },
        },
        ...TRACK_ORDER.map((key) => el("option", { value: key, selected: draftBasis === key }, BASIS_LABELS[key])));
        basisSelect.value = draftBasis;
        const milestoneInput = el("input", {
          id: fMilestoneId,
          name: "milestone",
          type: "text",
          maxLength: 200,
          required: true,
          value: draftMilestone,
          placeholder: "What happened, e.g. Cells split for the 12th time (passage 12) and passed a quality check",
          dataset: { fk: "f-milestone" },
          onInput: (ev) => { draftMilestone = ev.target.value; },
        });
        const sourceInput = el("input", {
          id: fSourceId,
          name: "source",
          type: "text",
          maxLength: 300,
          required: true,
          value: draftSource,
          placeholder: "Where this is written down, e.g. Notebook p. 42",
          dataset: { fk: "f-source" },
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
            formOpen = true;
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
              lastRemoved = null;
              selectedModel = created.model;
              selectedNodeUid = created._uid;
              draftModel = created.model;
              draftDate = "";
              draftMilestone = "";
              draftSource = "";
              saveIfPersistent();
              setStatus(`Added “${created.milestone}” to ${created.model} as pending review.`);
              formMessage = `Added to ${created.model} on ${formatDate(created.date)} as pending review. It is selected on the chart above.`;
              formTone = "info";
              pendingFocusKey = "f-date";
              render();
            } catch (err) {
              formMessage = `Not added: ${String(err?.message || err).replace(/^Each record needs/, "the milestone needs")}`;
              formTone = "fail";
              render();
            }
          },
        },
        el("div", { className: "p3-form-grid" },
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fModelId }, "Model ID"),
            modelInput,
            el("datalist", { id: fModelListId }, ...models.map((m) => el("option", { value: m })))
          ),
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fDateId }, "Date"),
            dateInput
          ),
          el("div", { className: "p3-form-field" },
            el("label", { htmlFor: fBasisId }, "Record type"),
            basisSelect
          ),
          el("div", { className: "p3-form-field is-wide" },
            el("label", { htmlFor: fMilestoneId }, "Milestone"),
            milestoneInput
          ),
          el("div", { className: "p3-form-field is-wide" },
            el("label", { htmlFor: fSourceId }, "Source"),
            sourceInput
          )
        ),
        el("div", { className: "p3-form-actions" },
          el("button", { type: "submit", className: "cme-btn cme-btn-primary", dataset: { fk: "f-submit" } }, "Add milestone"),
          el("p", {
            className: "p3-form-msg",
            role: "status",
            dataset: { tone: formMessage ? formTone : undefined },
          }, formMessage || "A new model ID starts a new timeline. New milestones start as pending review (not yet checked).")
        ));

        const formDetails = el("details", {
          className: "p3-form-details",
          open: formOpen || !models.length,
          onToggle: (ev) => { formOpen = Boolean(ev.target.open); },
        },
        el("summary", { dataset: { fk: "form-summary" } },
          el("span", { className: "p3-form-title" }, "Add a milestone"),
          el("span", { className: "p3-form-hint" }, "Saved in this browser only")),
        form);

        root.replaceChildren(header, banner, toolbar, statusNode, deltaStrip, viewSection, formDetails);
        formMessage = "";
        formTone = "";

        if (focusKey) root.querySelector(`[data-fk="${focusKey}"]`)?.focus?.();
      }

      render();

      return {
        update(nextCtx) {
          // The timeline keeps its own records and does not follow the shared selection.
          currentCtx = nextCtx;
        },
        unmount() {
          unmounted = true;
          importSeq++;
          container.replaceChildren();
        },
      };
    },
  });
})();
