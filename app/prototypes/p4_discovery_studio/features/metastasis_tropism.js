(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) {
    throw new Error("window.CME must be initialized before registering p4-metastasis-tropism.");
  }

  const ORGANS = [
    { key: "brain", label: "Brain" },
    { key: "lung", label: "Lung" },
    { key: "liver", label: "Liver" },
    { key: "bone", label: "Bone" },
    { key: "kidney", label: "Kidney" },
      { key: "all5", label: "All five organs" },
  ];

  const INDIVIDUAL_ORGANS = ORGANS.slice(0, 5);
  const DEFAULT_3D_YAW = 0.24;
  const DEFAULT_3D_PITCH = 0.08;
  const MESH_CACHE = new WeakMap();

  function hexToRgb(hex) {
    const clean = String(hex || "#CBD5E1").replace("#", "");
    if (clean.length !== 6) return [203, 213, 225];
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }

  function prepare3DMesh(mesh) {
    if (!mesh || !Array.isArray(mesh.v) || !Array.isArray(mesh.f)) return null;
    const verts = new Float32Array(mesh.v);
    const faces = new Uint16Array(mesh.f);
    const vCount = Math.floor(verts.length / 3);
    const fCount = Math.floor(faces.length / 3);
    if (!vCount || !fCount) return null;
    return {
      label: mesh.label || "",
      centroid: Array.isArray(mesh.centroid) ? mesh.centroid : [0, 0, 0],
      verts,
      faces,
      vCount,
      fCount,
      px: new Float32Array(vCount),
      py: new Float32Array(vCount),
      pz: new Float32Array(vCount),
    };
  }

  function getPreparedBundle(organs3d) {
    if (!organs3d || !organs3d.organs) return null;
    if (MESH_CACHE.has(organs3d)) return MESH_CACHE.get(organs3d);
    const body = prepare3DMesh(organs3d.body);
    const organs = {};
    for (const o of INDIVIDUAL_ORGANS) {
      const m = prepare3DMesh(organs3d.organs[o.key]);
      if (m) organs[o.key] = m;
    }
    const prepared = {
      bounds: organs3d.bounds || { min: [-270, -530, -162], max: [270, 530, 162] },
      body,
      organs,
    };
    MESH_CACHE.set(organs3d, prepared);
    return prepared;
  }

  function projectMeshVertices(mesh, cx, cy, scale, camDist, sinY, cosY, sinP, cosP) {
    const { verts, vCount, px, py, pz } = mesh;
    for (let i = 0; i < vCount; i++) {
      const idx = i * 3;
      const x = verts[idx];
      const y = verts[idx + 1];
      const z = verts[idx + 2];
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      const persp = camDist / Math.max(240, camDist - z2);
      px[i] = cx + x1 * scale * persp;
      py[i] = cy - y2 * scale * persp;
      pz[i] = z2;
    }
  }

  function projectPoint3D(pt, cx, cy, scale, camDist, sinY, cosY, sinP, cosP) {
    const [x, y, z] = pt;
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;
    const persp = camDist / Math.max(240, camDist - z2);
    return {
      x: cx + x1 * scale * persp,
      y: cy - y2 * scale * persp,
      z: z2,
    };
  }

  function pointInTriangle(x, y, tri) {
    const d1 = (x - tri.x1) * (tri.y0 - tri.y1) - (tri.x0 - tri.x1) * (y - tri.y1);
    const d2 = (x - tri.x2) * (tri.y1 - tri.y2) - (tri.x1 - tri.x2) * (y - tri.y2);
    const d3 = (x - tri.x0) * (tri.y2 - tri.y0) - (tri.x2 - tri.x0) * (y - tri.y0);
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNeg && hasPos);
  }

  const QUICK_CANCERS = [
    "Ewing Sarcoma",
    "Neuroblastoma",
    "Rhabdomyosarcoma",
    "Osteosarcoma",
    "Glioblastoma",
    "Melanoma",
  ];

  const METMAP_INSPECT_EXAMPLES = [
    "Ewing's Sarcoma",
    "Neuroblastoma",
    "Osteosarcoma",
  ];

  const MET_BREAKS = [-3.5, -3.0, -2.5, -2.0];
  const MET_TIER_NAMES = ["Lowest", "Low", "Moderate", "Elevated", "High"];
  const CLINICAL_BLUE_RAMP = [
    ["#F8FAFC", "#334155"],
    ["#EBF3FA", "#1E3A5F"],
    ["#CBE0F5", "#0F2942"],
    ["#2E6BA8", "#FFFFFF"],
    ["#1B4573", "#FFFFFF"],
  ];

  function getClinicalBlueStep(value, formatNum) {
    const idx = MET_BREAKS.filter((b) => value >= b).length;
    const [bg, fg] = CLINICAL_BLUE_RAMP[idx];
    let label = "";
    if (idx === 0) {
      label = `< ${formatNum(MET_BREAKS[0], 2)}`;
    } else if (idx === MET_BREAKS.length) {
      label = `≥ ${formatNum(MET_BREAKS[idx - 1], 2)}`;
    } else {
      label = `${formatNum(MET_BREAKS[idx - 1], 2)} to ${formatNum(MET_BREAKS[idx], 2)}`;
    }
    return { index: idx, bg, fg, label: `${MET_TIER_NAMES[idx]} (${label})` };
  }

  function buildLegend(ui) {
    const { el, formatNum } = ui;
    const steps = el("div", { className: "p4-legend-steps", role: "list" },
      ...CLINICAL_BLUE_RAMP.map(([bg, fg], idx) => {
        let cutoff;
        if (idx === 0) cutoff = `below ${formatNum(MET_BREAKS[0], 1)}`;
        else if (idx === MET_BREAKS.length) cutoff = `${formatNum(MET_BREAKS[idx - 1], 1)} or above`;
        else cutoff = `${formatNum(MET_BREAKS[idx - 1], 1)} to ${formatNum(MET_BREAKS[idx], 1)}`;
        return el("span", {
          className: "p4-legend-step",
          role: "listitem",
          style: { backgroundColor: bg, color: fg },
        },
        el("strong", null, MET_TIER_NAMES[idx]),
        el("span", { className: "p4-legend-range" }, cutoff));
      })
    );
    return el("div", { className: "p4-legend", dataset: { p4MetLegend: "true" } },
      el("div", { className: "p4-scale" },
        el("span", { className: "p4-scale-end" }, "← Weaker spread"),
        steps,
        el("span", { className: "p4-scale-end" }, "Stronger spread →")
      ),
      el("p", { className: "p4-legend-disclosure" },
        "How to read this: darker blue means stronger spread in mice. Each colour shows a cancer group's average score on a log scale (log₁₀ metastatic potential). “% high” means the share of tested cell lines with a score above −2, the study's high-spread cutoff. The 3D map uses the same colours. These are mouse results, not a prediction for a patient."
      )
    );
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(String(val));
    }
    return String(val).replace(/["\\]/g, "\\$&");
  }

  function canonicalDiseaseKey(name, data) {
    return data.normalizeDisease(name).replace(/\bewings\b/g, "ewing");
  }

  function buildDiseaseOptions(allDiseases, data) {
    const byKey = new Map();
    for (const raw of allDiseases || []) {
      const name = String(raw || "").trim();
      if (!name) continue;
      const key = canonicalDiseaseKey(name, data);
      if (!key) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, name);
      } else if (name === "Ewing Sarcoma" || (existing !== "Ewing Sarcoma" && name.length < existing.length)) {
        byKey.set(key, name);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }

  function findFocusRow(rows, data, focusDisease) {
    if (!focusDisease || !Array.isArray(rows) || !rows.length) return null;
    const normFocus = canonicalDiseaseKey(focusDisease, data);
    const exact = rows.find((r) => canonicalDiseaseKey(r.cancerType, data) === normFocus);
    if (exact) return exact;
    return rows.find((r) => data.matchDisease(r.cancerType, focusDisease)) || null;
  }

  function getStrongestOrgan(row) {
    let strongestOrgan = INDIVIDUAL_ORGANS[0];
    for (const o of INDIVIDUAL_ORGANS) {
      if (row.potentials[o.key] > row.potentials[strongestOrgan.key]) {
        strongestOrgan = o;
      }
    }
    return {
      organ: strongestOrgan,
      value: row.potentials[strongestOrgan.key],
      pct: row.pctMet[strongestOrgan.key],
    };
  }

  function buildOrganBars(ui, row) {
    const { el, formatNum } = ui;
    const barRows = ORGANS.map((o) => {
      const val = row.potentials[o.key];
      const pct = row.pctMet[o.key];
      const step = getClinicalBlueStep(val, formatNum);
      const pctWidth = Math.max(0, Math.min(100, ((val - (-4.0)) / 4.0) * 100));
      return el("div", { className: `p4-organ-bar-row${o.key === "all5" ? " is-all5" : ""}` },
        el("div", { className: "p4-organ-bar-label" },
          el("strong", null, o.label),
          el("span", { className: "p4-organ-bar-pct" }, `${pct}% high`)
        ),
        el("div", {
          className: "p4-organ-track",
          role: "img",
          "aria-label": `${o.label}: average score ${formatNum(val, 2)}; ${pct}% of cell lines above the high-spread cutoff`,
        },
        el("span", {
          className: "p4-organ-fill",
          style: {
            width: `${pctWidth.toFixed(1)}%`,
            backgroundColor: step.bg,
          },
        })),
        el("div", { className: "p4-organ-bar-val" },
          el("span", {
            className: "p4-organ-val-pill",
            style: { backgroundColor: step.bg, color: step.fg },
          }, formatNum(val, 2))
        )
      );
    });

    return el("div", { className: "p4-organ-bars" },
      el("p", { className: "p4-organ-bars-title" }, "Average spread score by organ (log scale)"),
      el("div", { className: "p4-organ-bar-row p4-organ-axis-row", "aria-hidden": "true" },
        el("span"),
        el("div", { className: "p4-organ-axis" },
          el("span", null, "−4"),
          el("span", null, "−2 (high)"),
          el("span", null, "0")
        ),
        el("span")
      ),
      ...barRows
    );
  }

  function sortRows(rows, sortKey) {
    const copy = rows.slice();
    if (sortKey === "cancerType") {
      copy.sort((a, b) => a.cancerType.localeCompare(b.cancerType));
    } else if (sortKey === "nLines") {
      copy.sort((a, b) => (b.nLines - a.nLines) || (b.potentials.all5 - a.potentials.all5) || a.cancerType.localeCompare(b.cancerType));
    } else {
      const key = ORGANS.some((o) => o.key === sortKey) ? sortKey : "all5";
      copy.sort((a, b) => (b.potentials[key] - a.potentials[key]) || a.cancerType.localeCompare(b.cancerType));
    }
    return copy;
  }

  CME.registerFeature({
    id: "p4-metastasis-tropism",
    prototype: "p4_discovery_studio",
    title: "How cancer cells spread to organs in mice (MetMap 500)",
    slot: "summary",

    mount(container, initialCtx) {
      let ctx = initialCtx;
      let searchQuery = "";
      let sortKey = "all5";
      let showPctMet = true;

      let viewYaw = DEFAULT_3D_YAW;
      let viewPitch = DEFAULT_3D_PITCH;
      let showBodyShell = true;
      let selectedOrganKey = "";
      let activeOrganObserver = null;
      let lastInspectorKey = null;

      let searchInputEl = null;
      let sortSelectEl = null;
      let pctCheckboxEl = null;
      let focusSelectEl = null;
      let cancerSelectEl = null;
      let customOptionEl = null;
      let canonicalOptions = [];
      let sourceBriefHost = null;
      let quickCancersHost = null;
      let briefNoteHost = null;
      let sourceGridHost = null;
      let headerFocusHost = null;
      let toolbarMetaHost = null;
      let bodyHost = null;
      let tablePaneHost = null;
      let metInspectorHost = null;
      let rootEl = null;

      function disconnectOrganObserver() {
        if (activeOrganObserver && typeof activeOrganObserver.disconnect === "function") {
          activeOrganObserver.disconnect();
        }
        activeOrganObserver = null;
      }

      function buildOrgan3DPanel(focusRow, focusDisease, heightPx = 250) {
        const { el, badge, link, formatNum } = ctx.ui;
        const prepared = getPreparedBundle(ctx.data?.organs3d);
        if (!prepared) return null;

        disconnectOrganObserver();

        const strongest = focusRow ? getStrongestOrgan(focusRow) : null;
        const bodyId = ctx.uid("organ3d-body");
        let lastHitTris = [];

        const stageWrap = el("div", { className: "p4-organ3d-stage" });
        const canvas = el("canvas", {
          className: "p4-organ3d-canvas",
          tabindex: "0",
          role: "img",
          style: { height: `${heightPx}px` },
          "aria-label": focusRow
            ? `3D map of five organs coloured by how strongly ${focusRow.cancerType} cell lines spread to each in mice (MetMap 500). Drag or use the arrow keys to rotate, R to reset. Use the organ buttons below to spotlight one organ.`
            : `3D map of five reference organs. ${focusDisease} is not in MetMap 500, so the organs are not coloured. Drag or use the arrow keys to rotate.`,
        });
        stageWrap.appendChild(canvas);
        stageWrap.appendChild(el("span", { className: "p4-organ3d-hint", "aria-hidden": "true" },
          focusRow ? "Drag to turn the view · Select an organ" : "Drag to turn the view"));

        const readoutHost = el("div", { className: "p4-organ3d-readout", "aria-live": "polite" });
        const pillRefs = new Map();
        const presetRefs = new Map();

        function organColorInfo(organKey) {
          if (!focusRow) {
            return { hex: "#CBD5E1", rgb: [203, 213, 225], val: null, pct: null };
          }
          const val = focusRow.potentials[organKey];
          const pct = focusRow.pctMet[organKey];
          const step = getClinicalBlueStep(val, formatNum);
          return { hex: step.bg, rgb: hexToRgb(step.bg), val, pct, step };
        }

        function updateOrganReadoutAndPills() {
          for (const [k, btn] of pillRefs.entries()) {
            btn.setAttribute("aria-pressed", String(selectedOrganKey === k));
          }
          for (const [preset, btn] of presetRefs.entries()) {
            const isActive = Math.abs(viewYaw - preset.yaw) < 0.001 && Math.abs(viewPitch - preset.pitch) < 0.001;
            btn.setAttribute("aria-pressed", String(isActive));
          }
          if (!focusRow) {
            readoutHost.textContent = `${focusDisease} is not in MetMap 500, so the organs are shown in grey. A gap in coverage is not a score of zero.`;
            return;
          }
          const target = selectedOrganKey
            ? (INDIVIDUAL_ORGANS.find((o) => o.key === selectedOrganKey) || strongest.organ)
            : strongest.organ;
          const val = focusRow.potentials[target.key];
          const pct = focusRow.pctMet[target.key];
          const prefix = selectedOrganKey ? "Selected organ" : "Strongest spread";
          readoutHost.replaceChildren(
            el("strong", null, `${prefix}: ${target.label}`),
            ` · average score ${formatNum(val, 2)} · ${pct}% of the ${focusRow.nLines} cell lines tested show high spread`
          );
        }

        function draw3D() {
          if (!canvas || typeof canvas.getContext !== "function") return;
          const ctx2d = canvas.getContext("2d");
          if (!ctx2d) return;

          const cssW = Math.max(220, canvas.clientWidth || stageWrap.clientWidth || 310);
          const cssH = heightPx;
          const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
          const targetW = Math.round(cssW * dpr);
          const targetH = Math.round(cssH * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx2d.clearRect(0, 0, cssW, cssH);
          ctx2d.fillStyle = "#fdfcfa";
          ctx2d.fillRect(0, 0, cssW, cssH);

          const bMin = prepared.bounds.min || [-270, -530, -162];
          const bMax = prepared.bounds.max || [270, 530, 162];
          const spanX = Math.max(100, bMax[0] - bMin[0]);
          const spanY = Math.max(200, bMax[1] - bMin[1]);
          const scale = Math.min((cssW * 0.78) / spanX, (cssH * 0.84) / spanY);
          const cx = cssW * 0.5;
          const cy = cssH * 0.51;
          const camDist = 1850;
          const sinY = Math.sin(viewYaw);
          const cosY = Math.cos(viewYaw);
          const sinP = Math.sin(viewPitch);
          const cosP = Math.cos(viewPitch);

          // Light direction (upper front-left)
          const lLen = Math.hypot(-0.42, 0.58, 0.69);
          const lx = -0.42 / lLen;
          const ly = 0.58 / lLen;
          const lz = 0.69 / lLen;

          let bodyBack = null;
          let bodyFront = null;
          if (showBodyShell && prepared.body) {
            const bm = prepared.body;
            projectMeshVertices(bm, cx, cy, scale, camDist, sinY, cosY, sinP, cosP);
            bodyBack = [];
            bodyFront = [];
            const { faces, fCount, px, py, pz } = bm;
            for (let t = 0; t < fCount; t++) {
              const i0 = faces[t * 3];
              const i1 = faces[t * 3 + 1];
              const i2 = faces[t * 3 + 2];
              const avgZ = (pz[i0] + pz[i1] + pz[i2]) / 3;
              const ux = px[i1] - px[i0];
              const uy = py[i1] - py[i0];
              const uz = pz[i1] - pz[i0];
              const vx = px[i2] - px[i0];
              const vy = py[i2] - py[i0];
              const vz = pz[i2] - pz[i0];
              // In screen coords py is flipped (-y), negate y cross components smoothly
              const nx = uy * vz - uz * vy;
              const ny = uz * vx - ux * vz;
              const nz = ux * vy - uy * vx;
              const nLen = Math.hypot(nx, ny, nz) || 1;
              const nzAbs = Math.abs(nz) / nLen;
              const item = { i0, i1, i2, avgZ, nzAbs };
              if (avgZ < 0) bodyBack.push(item);
              else bodyFront.push(item);
            }
            bodyBack.sort((a, b) => a.avgZ - b.avgZ);
            bodyFront.sort((a, b) => a.avgZ - b.avgZ);

            // 1. Back half of translucent body silhouette
            ctx2d.lineWidth = 0.45;
            for (const item of bodyBack) {
              ctx2d.beginPath();
              ctx2d.moveTo(px[item.i0], py[item.i0]);
              ctx2d.lineTo(px[item.i1], py[item.i1]);
              ctx2d.lineTo(px[item.i2], py[item.i2]);
              ctx2d.closePath();
              ctx2d.fillStyle = "rgba(148, 163, 184, 0.12)";
              ctx2d.fill();
              ctx2d.strokeStyle = "rgba(148, 163, 184, 0.10)";
              ctx2d.stroke();
            }
          }

          // 2. Depth-sort all 5 organs together
          const organTris = [];
          for (const o of INDIVIDUAL_ORGANS) {
            const om = prepared.organs[o.key];
            if (!om) continue;
            projectMeshVertices(om, cx, cy, scale, camDist, sinY, cosY, sinP, cosP);
            const { rgb } = organColorInfo(o.key);
            const isDimmed = Boolean(selectedOrganKey && selectedOrganKey !== o.key);
            const isSpot = Boolean(selectedOrganKey && selectedOrganKey === o.key);
            const alpha = isDimmed ? 0.25 : 0.96;
            const { faces, fCount, px, py, pz } = om;

            for (let t = 0; t < fCount; t++) {
              const i0 = faces[t * 3];
              const i1 = faces[t * 3 + 1];
              const i2 = faces[t * 3 + 2];
              const x0 = px[i0];
              const y0 = py[i0];
              const z0 = pz[i0];
              const x1 = px[i1];
              const y1 = py[i1];
              const z1 = pz[i1];
              const x2 = px[i2];
              const y2 = py[i2];
              const z2 = pz[i2];

              const ux = x1 - x0;
              const uy = -(y1 - y0);
              const uz = z1 - z0;
              const vx = x2 - x0;
              const vy = -(y2 - y0);
              const vz = z2 - z0;
              let nx = uy * vz - uz * vy;
              let ny = uz * vx - ux * vz;
              let nz = ux * vy - uy * vx;
              const nLen = Math.hypot(nx, ny, nz);
              if (nLen < 1e-4) continue;
              nx /= nLen;
              ny /= nLen;
              nz /= nLen;
              if (nz < 0) {
                nx = -nx;
                ny = -ny;
                nz = -nz;
              }
              const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
              const rim = Math.pow(1 - nz, 1.7);
              const shade = Math.min(1.08, 0.44 + 0.50 * ndotl + 0.12 * rim);
              const rCol = isDimmed
                ? Math.round((rgb[0] * 0.5 + 100) * shade)
                : Math.min(255, Math.round(rgb[0] * shade + (isSpot ? 12 : 4) * ndotl));
              const gCol = isDimmed
                ? Math.round((rgb[1] * 0.5 + 105) * shade)
                : Math.min(255, Math.round(rgb[1] * shade + (isSpot ? 14 : 6) * ndotl));
              const bCol = isDimmed
                ? Math.round((rgb[2] * 0.5 + 112) * shade)
                : Math.min(255, Math.round(rgb[2] * shade + (isSpot ? 18 : 8) * ndotl));

              organTris.push({
                organKey: o.key,
                x0,
                y0,
                x1,
                y1,
                x2,
                y2,
                avgZ: (z0 + z1 + z2) / 3,
                fill: `rgba(${rCol},${gCol},${bCol},${alpha})`,
                stroke: `rgba(${Math.max(0, rCol - 52)},${Math.max(0, gCol - 40)},${Math.max(0, bCol - 24)},${isDimmed ? 0.14 : 0.6})`,
              });
            }
          }

          organTris.sort((a, b) => a.avgZ - b.avgZ);
          ctx2d.lineWidth = 0.45;
          for (const tri of organTris) {
            ctx2d.beginPath();
            ctx2d.moveTo(tri.x0, tri.y0);
            ctx2d.lineTo(tri.x1, tri.y1);
            ctx2d.lineTo(tri.x2, tri.y2);
            ctx2d.closePath();
            ctx2d.fillStyle = tri.fill;
            ctx2d.fill();
            ctx2d.strokeStyle = tri.stroke;
            ctx2d.stroke();
          }
          lastHitTris = organTris;

          // 3. Translucent front glass silhouette (Fresnel rim + subtle outline)
          if (showBodyShell && prepared.body && bodyFront) {
            const { px, py } = prepared.body;
            ctx2d.lineWidth = 0.55;
            for (const item of bodyFront) {
              const fresnel = Math.pow(Math.max(0, 1 - item.nzAbs), 2.1);
              const fillA = (0.04 + fresnel * 0.14).toFixed(3);
              const strokeA = (0.03 + fresnel * 0.22).toFixed(3);
              ctx2d.beginPath();
              ctx2d.moveTo(px[item.i0], py[item.i0]);
              ctx2d.lineTo(px[item.i1], py[item.i1]);
              ctx2d.lineTo(px[item.i2], py[item.i2]);
              ctx2d.closePath();
              ctx2d.fillStyle = `rgba(226, 232, 240, ${fillA})`;
              ctx2d.fill();
              ctx2d.strokeStyle = `rgba(100, 116, 139, ${strokeA})`;
              ctx2d.stroke();
            }
          }

          // 4. Clean leader annotation for highlighted / strongest organ
          const labelKey = selectedOrganKey || (strongest ? strongest.organ.key : "");
          if (labelKey && prepared.organs[labelKey] && focusRow) {
            const om = prepared.organs[labelKey];
            const orgInfo = INDIVIDUAL_ORGANS.find((o) => o.key === labelKey);
            const pt = projectPoint3D(om.centroid, cx, cy, scale, camDist, sinY, cosY, sinP, cosP);
            const text = `${orgInfo?.label || labelKey} · ${formatNum(focusRow.potentials[labelKey], 2)}`;
            ctx2d.font = "600 11px -apple-system, BlinkMacSystemFont, sans-serif";
            const tw = ctx2d.measureText(text).width;
            const boxW = tw + 14;
            const boxH = 22;
            const preferRight = pt.x <= cx;
            const boxX = Math.max(8, Math.min(cssW - boxW - 8, preferRight ? cssW - boxW - 10 : 10));
            const boxY = Math.max(10, Math.min(cssH - boxH - 10, pt.y - boxH / 2));
            const anchorX = preferRight ? boxX : boxX + boxW;
            const anchorY = boxY + boxH / 2;

            ctx2d.beginPath();
            ctx2d.moveTo(pt.x, pt.y);
            ctx2d.lineTo(anchorX, anchorY);
            ctx2d.strokeStyle = "#0066CC";
            ctx2d.lineWidth = 1.25;
            ctx2d.stroke();

            ctx2d.beginPath();
            ctx2d.arc(pt.x, pt.y, 3.2, 0, Math.PI * 2);
            ctx2d.fillStyle = "#0066CC";
            ctx2d.fill();
            ctx2d.strokeStyle = "#FFFFFF";
            ctx2d.lineWidth = 1.2;
            ctx2d.stroke();

            ctx2d.fillStyle = "#FFFFFF";
            ctx2d.strokeStyle = "#CBD5E1";
            ctx2d.lineWidth = 1;
            ctx2d.beginPath();
            if (typeof ctx2d.roundRect === "function") {
              ctx2d.roundRect(boxX, boxY, boxW, boxH, 6);
            } else {
              ctx2d.rect(boxX, boxY, boxW, boxH);
            }
            ctx2d.fill();
            ctx2d.stroke();

            ctx2d.fillStyle = "#111827";
            ctx2d.textBaseline = "middle";
            ctx2d.fillText(text, boxX + 7, anchorY + 0.5);
          }
        }

        // Pointer drag-to-rotate + click hit-test; redraw at most once per animation frame.
        let dragState = null;
        let frameQueued = false;
        const scheduleDraw = () => {
          if (typeof requestAnimationFrame !== "function") return draw3D();
          if (frameQueued) return;
          frameQueued = true;
          requestAnimationFrame(() => {
            frameQueued = false;
            draw3D();
          });
        };
        canvas.addEventListener("pointerdown", (ev) => {
          if (ev.button !== 0) return;
          dragState = { x: ev.clientX, y: ev.clientY, yaw: viewYaw, pitch: viewPitch, moved: false };
          canvas.setPointerCapture?.(ev.pointerId);
        });
        canvas.addEventListener("pointermove", (ev) => {
          if (!dragState) return;
          const dx = ev.clientX - dragState.x;
          const dy = ev.clientY - dragState.y;
          if (!dragState.moved && (dx * dx + dy * dy) > 12) {
            dragState.moved = true;
          }
          if (dragState.moved) {
            viewYaw = dragState.yaw + dx * 0.012;
            viewPitch = Math.max(-0.95, Math.min(0.95, dragState.pitch + dy * 0.01));
            scheduleDraw();
            if (!dragState.synced) {
              dragState.synced = true;
              updateOrganReadoutAndPills();
            }
          }
        });
        canvas.addEventListener("pointerup", (ev) => {
          if (!dragState) return;
          const wasMoved = dragState.moved;
          dragState = null;
          if (!wasMoved && canvas.getBoundingClientRect) {
            const rect = canvas.getBoundingClientRect();
            const pxX = ev.clientX - rect.left;
            const pxY = ev.clientY - rect.top;
            for (let i = lastHitTris.length - 1; i >= 0; i--) {
              if (pointInTriangle(pxX, pxY, lastHitTris[i])) {
                const hitKey = lastHitTris[i].organKey;
                selectedOrganKey = selectedOrganKey === hitKey ? "" : hitKey;
                updateOrganReadoutAndPills();
                draw3D();
                return;
              }
            }
            if (selectedOrganKey) {
              selectedOrganKey = "";
              updateOrganReadoutAndPills();
              draw3D();
            }
          }
        });
        canvas.addEventListener("pointercancel", () => {
          dragState = null;
        });
        canvas.addEventListener("keydown", (ev) => {
          if (ev.key === "ArrowLeft") {
            viewYaw -= 0.18;
          } else if (ev.key === "ArrowRight") {
            viewYaw += 0.18;
          } else if (ev.key === "ArrowUp") {
            viewPitch = Math.max(-0.95, viewPitch - 0.14);
          } else if (ev.key === "ArrowDown") {
            viewPitch = Math.min(0.95, viewPitch + 0.14);
          } else if (ev.key === "r" || ev.key === "R" || ev.key === "0") {
            viewYaw = DEFAULT_3D_YAW;
            viewPitch = DEFAULT_3D_PITCH;
          } else {
            return;
          }
          ev.preventDefault();
          updateOrganReadoutAndPills();
          draw3D();
        });

        const bodyCheckbox = el("input", {
          id: bodyId,
          type: "checkbox",
          checked: showBodyShell,
          "aria-label": "Show body outline",
          onChange: (ev) => {
            showBodyShell = Boolean(ev.target.checked);
            draw3D();
          },
        });

        const presets = [
          { label: "Front", aria: "Front view", yaw: DEFAULT_3D_YAW, pitch: DEFAULT_3D_PITCH },
          { label: "Side", aria: "Side view", yaw: Math.PI / 2, pitch: 0.05 },
          { label: "Back", aria: "Back view", yaw: Math.PI, pitch: 0.06 },
        ];

        const toolbar = el("div", { className: "p4-organ3d-toolbar" },
          el("div", { className: "p4-organ3d-angles", role: "group", "aria-label": "3D view angle" },
            el("span", { className: "p4-organ3d-label", "aria-hidden": "true" }, "View"),
            ...presets.map((p) => {
              const btn = el("button", {
                type: "button",
                className: "p4-organ3d-btn",
                "aria-label": p.aria,
                "aria-pressed": "false",
                onClick: () => {
                  viewYaw = p.yaw;
                  viewPitch = p.pitch;
                  updateOrganReadoutAndPills();
                  draw3D();
                },
              }, p.label);
              presetRefs.set(p, btn);
              return btn;
            }),
            el("button", {
              type: "button",
              className: "p4-organ3d-btn p4-organ3d-reset",
              "aria-label": "Reset the 3D view and clear the organ spotlight",
              title: "Reset the angle and clear the organ spotlight",
              onClick: () => {
                viewYaw = DEFAULT_3D_YAW;
                viewPitch = DEFAULT_3D_PITCH;
                selectedOrganKey = "";
                updateOrganReadoutAndPills();
                draw3D();
              },
            }, "Reset")
          ),
          el("label", { className: "p4-toggle-label p4-organ3d-body-toggle", htmlFor: bodyId },
            bodyCheckbox,
            "Show body outline"
          )
        );

        const pills = el("div", { className: "p4-organ3d-pills", role: "group", "aria-label": "Spotlight one organ" },
          el("span", { className: "p4-organ3d-label", "aria-hidden": "true" }, "Spotlight"),
          ...INDIVIDUAL_ORGANS.map((o) => {
            const info = organColorInfo(o.key);
            const btn = el("button", {
              type: "button",
              className: "p4-organ3d-pill",
              "aria-pressed": String(selectedOrganKey === o.key),
              "aria-label": info.val === null
                ? `Spotlight ${o.label}`
                : `Spotlight ${o.label}, average score ${formatNum(info.val, 2)}`,
              title: info.val === null ? o.label : `${o.label}: ${formatNum(info.val, 2)} (${info.step.label})`,
              dataset: { organ3d: o.key },
              onClick: () => {
                selectedOrganKey = selectedOrganKey === o.key ? "" : o.key;
                updateOrganReadoutAndPills();
                draw3D();
              },
            },
            el("span", {
              className: "p4-organ3d-swatch",
              style: { backgroundColor: info.hex },
              "aria-hidden": "true",
            }),
            o.label);
            pillRefs.set(o.key, btn);
            return btn;
          })
        );

        updateOrganReadoutAndPills();
        scheduleDraw();
        if (typeof ResizeObserver === "function") {
          activeOrganObserver = new ResizeObserver(scheduleDraw);
          activeOrganObserver.observe(stageWrap);
        }

        return el("section", {
          className: "p4-organ3d-card",
          dataset: { p4Organ3d: "true" },
          "aria-label": "3D organ map coloured by MetMap 500 spread",
        },
        el("div", { className: "p4-organ3d-head" },
          el("strong", null, "3D map of the five organs"),
          badge(focusRow ? "Coloured by spread in mice" : "Not in MetMap 500", focusRow ? "info" : "unknown")
        ),
        stageWrap,
        readoutHost,
        toolbar,
        pills,
        el("p", { className: "p4-organ3d-credit" },
          "3D anatomy comes from the HuBMAP Human Reference Atlas (HRA) 3D Reference Object Library, ",
          ctx.data?.organs3d?.licenseUrl ? link("CC BY 4.0", ctx.data.organs3d.licenseUrl) : "CC BY 4.0",
          ". Bone is shown as the pelvis. The colours show results from mice placed on a human reference body. This is not a scan of a patient."
        ));
      }

      function buildSourceBriefShell() {
        const { el } = ctx.ui;
        const cancerSelectId = ctx.uid("overview-cancer-select");
        canonicalOptions = buildDiseaseOptions(ctx.data?.allDiseases || [], ctx.data);
        customOptionEl = null;

        cancerSelectEl = el("select", {
          id: cancerSelectId,
          className: "p4-cancer-select",
          "aria-label": "Cancer type to focus this page on",
          onChange: (ev) => ctx.state.set({ selectedDisease: ev.target.value }),
        },
        el("option", { value: "" }, "Ewing Sarcoma (default)"),
        ...canonicalOptions.map((d) => el("option", { value: d }, d)));

        quickCancersHost = el("div", {
          className: "p4-quick-cancers",
          role: "group",
          "aria-label": "Quick picks",
        });

        const switcher = el("div", { className: "p4-cancer-switcher" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: cancerSelectId }, "Cancer type"),
            cancerSelectEl
          ),
          quickCancersHost
        );

        briefNoteHost = el("p", { className: "p4-brief-note" });
        sourceGridHost = el("div", { className: "p4-source-grid" });

        return el("section", {
          className: "p4-source-brief",
          dataset: { p4SourceBrief: "true" },
          "aria-label": "Selected cancer evidence summary across three separate sources",
        }, switcher, briefNoteHost, sourceGridHost);
      }

      function renderSourceBrief(selectedDisease, focusDisease) {
        if (!sourceBriefHost || !cancerSelectEl || !quickCancersHost || !briefNoteHost || !sourceGridHost) return;
        const { el, badge, formatNum } = ctx.ui;

        if (customOptionEl) {
          customOptionEl.remove();
          customOptionEl = null;
        }
        if (!selectedDisease) {
          cancerSelectEl.value = "";
        } else {
          const exactOpt = canonicalOptions.find((d) => d === selectedDisease);
          const canonicalOpt = exactOpt || canonicalOptions.find(
            (d) => canonicalDiseaseKey(d, ctx.data) === canonicalDiseaseKey(selectedDisease, ctx.data)
          );
          if (canonicalOpt) {
            cancerSelectEl.value = canonicalOpt;
          } else {
            customOptionEl = el("option", { value: selectedDisease }, selectedDisease);
            cancerSelectEl.appendChild(customOptionEl);
            cancerSelectEl.value = selectedDisease;
          }
        }

        const pillNodes = QUICK_CANCERS.map((d) => {
          const isPressed = Boolean(
            focusDisease && (
              canonicalDiseaseKey(d, ctx.data) === canonicalDiseaseKey(focusDisease, ctx.data) ||
              ctx.data.matchDisease(d, focusDisease)
            )
          );
          return el("button", {
            type: "button",
            className: "p4-quick-pill",
            "aria-pressed": String(isPressed),
            onClick: () => ctx.state.set({ selectedDisease: d }),
          }, d);
        });
        if (selectedDisease) {
          pillNodes.push(
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Back to default")
          );
        }
        quickCancersHost.replaceChildren(...pillNodes);

        briefNoteHost.replaceChildren(
          "Three sources answer different questions about ",
          el("strong", null, focusDisease),
          ". The results come from mice, lab-grown cancer cells, or computer predictions. We show them side by side because they measure different things. They are not results from patients and are not medical advice."
        );

        const metRows = ctx.data?.metastasis?.rows || [];
        const metRow = findFocusRow(metRows, ctx.data, focusDisease);
        const metStrongest = metRow ? getStrongestOrgan(metRow) : null;
        const metCard = el("article", { className: "p4-source-card", dataset: { source: "metmap" } },
          badge("Measured in mice · MetMap 500", "verified"),
          el("h3", null, "How cancer cells spread to organs in mice"),
          metRow
            ? el("p", { className: "p4-source-value" }, `Strongest spread: ${metStrongest.organ.label} (score ${formatNum(metStrongest.value, 2)})`)
            : el("p", { className: "p4-source-value is-missing" }, "Not in MetMap 500"),
          el("p", { className: "p4-source-meta" },
            metRow
              ? `${metRow.nLines} cancer cell lines tested in mice · score across all five organs ${formatNum(metRow.potentials.all5, 2)} · ${metRow.pctMet.all5}% of lines show high spread`
              : `No MetMap 500 group matches ${focusDisease}. A group needs at least 5 tested cell lines. A gap in coverage is not a score of zero.`
          ),
          el("p", { className: "p4-source-caveat" },
            metRow
              ? "Scores use a log scale: closer to 0 means stronger spread in mice. This does not predict what will happen to a patient."
              : `All ${metRows.length} groups that were tested are listed below.`
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const sec = rootEl?.querySelector(".p4-met-section");
              sec?.scrollIntoView?.({ behavior: "smooth", block: "start" });
              sec?.focus?.({ preventScroll: true });
            },
          }, "See organ map ↓")
        );

        const embModels = ctx.data?.embedding?.models || [];
        const auditModels = ctx.data?.audit?.models || [];
        const matchedEmb = embModels.filter((m) => ctx.data.matchDisease(m.disease, focusDisease));
        const mappedCount = matchedEmb.length;
        const peddepCount = matchedEmb.filter((m) => m.inPeddep).length;
        const catalogCount = matchedEmb.filter((m) => m.inCatalog).length;
        const unmapped = auditModels.filter((m) => !m.mapped && ctx.data.matchDisease(m.disease, focusDisease));
        const peddepMappedTotal = embModels.filter((m) => m.inPeddep).length;
        const peddepTotal = auditModels.length;
        const crisprCard = el("article", { className: "p4-source-card", dataset: { source: "crispr" } },
          badge("Measured in cell lines · DepMap 26Q1", "info"),
          el("h3", null, "Genes the cancer cells need to survive (CRISPR screen)"),
          mappedCount > 0
            ? el("p", { className: "p4-source-value" }, `${mappedCount} cell line${mappedCount === 1 ? "" : "s"} on the map`)
            : el("p", { className: "p4-source-value is-missing" }, "No cell lines under this label"),
          el("p", { className: "p4-source-meta" },
            mappedCount > 0
            ? `${peddepCount} from PedDep 2021 · ${catalogCount} found in the checked catalog${unmapped.length ? ` · plus ${unmapped.length} older (20Q1) line${unmapped.length === 1 ? "" : "s"} not on the map (${unmapped.map((u) => u.name).join(", ")})` : ""}`
              : `No DepMap 26Q1 cell line has the label "${focusDisease}"${unmapped.length ? ` (${unmapped.length} older 20Q1 line${unmapped.length === 1 ? "" : "s"} not on the map: ${unmapped.map((u) => u.name).join(", ")})` : ""}. No match means there is no result for this label, not that the cancer has no gene needs. Browse all ${embModels.length.toLocaleString()} cell lines by tissue type below.`
          ),
          el("p", { className: "p4-source-caveat" },
            `A CRISPR screen switches off genes one at a time to find which ones cancer cells need to survive. DepMap is a public database of these experiments on about 1,200 cancer cell lines; 26Q1 is its early-2026 release. ${peddepMappedTotal} of ${peddepTotal} childhood-cancer cell lines in PedDep 2021 (Dharia et al.) have 26Q1 data.`
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const target = typeof document !== "undefined" ? document.querySelector(".cme-feat-p4-dependency-map") : null;
              if (target) target.scrollIntoView?.({ behavior: "smooth", block: "start" });
              else CME.workbench?.navigate?.("dependencies");
            },
          }, "Open CRISPR map →")
        );

        const scrRows = ctx.data?.screening?.rows || [];
        const drugs = ctx.data?.screening?.drugs || [];
        const scrRow = findFocusRow(scrRows, ctx.data, focusDisease);
        const rankedDrugs = scrRow
          ? drugs
            .map((drug) => ({ drug, z: scrRow.scores[drug] }))
            .filter((x) => Number.isFinite(x.z))
            .sort((a, b) => (a.z - b.z) || a.drug.localeCompare(b.drug))
          : [];
        const topDrug = rankedDrugs[0] || null;
        const top3Drugs = rankedDrugs.slice(0, 3);
        const gdscCard = el("article", { className: "p4-source-card", dataset: { source: "gdsc2" } },
          badge("Computer prediction · GDSC2 v8.5", "predicted"),
          el("h3", null, "Computer estimate of drug effects on lab-grown cells"),
          topDrug
            ? el("p", { className: "p4-source-value" }, `Top: ${topDrug.drug} (${formatNum(topDrug.z, 2)})`)
            : el("p", { className: "p4-source-value is-missing" }, "Not in this prediction set"),
          el("p", { className: "p4-source-meta" },
            topDrug
              ? `Lowest predicted score across ${drugs.length} drugs${top3Drugs.length > 1 ? `, followed by ${top3Drugs.slice(1).map((x) => `${x.drug} (${formatNum(x.z, 2)})`).join(" and ")}` : ""}. Lower (more negative) means a stronger predicted effect in a lab dish.`
              : `None of the ${scrRows.length} cancer types in the GDSC2 v8.5 predictions matches ${focusDisease}. A gap in coverage is not a score of zero.`
          ),
          el("p", { className: "p4-source-caveat" },
            topDrug
              ? "This computer estimate is for cancer cells in a lab dish. It has not been tested in patients and is not medical advice."
              : "These are computer estimates for lab-grown cancer cells, not results from patients."
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const target = typeof document !== "undefined" ? document.querySelector(".cme-feat-p4-drug-heatmap") : null;
              if (target) target.scrollIntoView?.({ behavior: "smooth", block: "start" });
              else CME.workbench?.navigate?.("drug-response");
            },
          }, "Open drug heatmap →")
        );

        sourceGridHost.replaceChildren(metCard, crisprCard, gdscCard);
      }

      function buildHeader() {
        const { el, badge } = ctx.ui;
        headerFocusHost = el("div", { className: "p4-focus-bar" });
        return el("header", { className: "p4-module-head" },
          el("div", { className: "p4-module-head-top" },
            el("div", { className: "p4-module-title-row" },
              badge("Measured in mice · MetMap 500", "verified"),
              el("h2", { className: "p4-module-title" }, "Mouse Organ Metastasis (MetMap 500)")
            ),
            headerFocusHost
          ),
          el("p", { className: "p4-module-sub" },
            "This shows how cancer cells spread to five organs in mice, which helps researchers study where cancer cells may grow in this experiment. Darker blue means stronger spread. Scores use a log scale: closer to 0 means stronger spread, and above −2 counts as high spread. Each group includes at least 5 tested cancer cell lines. These results are from mice, not patients."
          )
        );
      }

      function renderFocusControls(selectedDisease, matchCount) {
        if (!headerFocusHost) return;
        const { el, badge } = ctx.ui;
        const nodes = [];
        if (selectedDisease) {
          const matchText = typeof matchCount === "number"
            ? (matchCount === 0 ? " · not in MetMap 500" : (matchCount > 1 ? ` · ${matchCount} matching rows` : ""))
            : "";
          nodes.push(
            badge(`Cancer focus: ${selectedDisease}${matchText}`, matchCount === 0 ? "unknown" : "info"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Clear focus")
          );
        } else {
          nodes.push(
            el("span", { className: "p4-focus-hint" }, "Click a cancer type name to focus the whole page on it.")
          );
        }
        headerFocusHost.replaceChildren(...nodes);
      }

      function buildMatrixShell() {
        const { el } = ctx.ui;
        const searchId = ctx.uid("met-search");
        const sortId = ctx.uid("met-sort");
        const pctId = ctx.uid("met-pct");

        searchInputEl = el("input", {
          id: searchId,
          type: "search",
          className: "p4-search-input",
          value: searchQuery,
          placeholder: "Filter cancer types…",
          "aria-label": "Filter MetMap 500 cancer types",
          onInput: (ev) => {
            searchQuery = ev.target.value;
            renderDynamicBody();
          },
        });

        sortSelectEl = el("select", {
          id: sortId,
          className: "p4-sort-select",
          "aria-label": "Sort MetMap 500 cancer types",
          onChange: (ev) => {
            sortKey = ev.target.value;
            renderDynamicBody();
          },
        },
        el("option", { value: "all5", selected: sortKey === "all5" }, "All 5 organs (strongest first)"),
        el("option", { value: "brain", selected: sortKey === "brain" }, "Brain (strongest first)"),
        el("option", { value: "lung", selected: sortKey === "lung" }, "Lung (strongest first)"),
        el("option", { value: "liver", selected: sortKey === "liver" }, "Liver (strongest first)"),
        el("option", { value: "bone", selected: sortKey === "bone" }, "Bone (strongest first)"),
        el("option", { value: "kidney", selected: sortKey === "kidney" }, "Kidney (strongest first)"),
        el("option", { value: "nLines", selected: sortKey === "nLines" }, "Cell lines tested (most first)"),
        el("option", { value: "cancerType", selected: sortKey === "cancerType" }, "Cancer type (A–Z)"));

        pctCheckboxEl = el("input", {
          id: pctId,
          type: "checkbox",
          checked: showPctMet,
          "aria-label": "Show the percentage of cell lines with high spread in each cell",
          onChange: (ev) => {
            showPctMet = Boolean(ev.target.checked);
            renderDynamicBody();
          },
        });

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Filter cancer types"),
            searchInputEl
          ),
          el("div", { className: "p4-control" },
            el("label", { htmlFor: sortId }, "Sort by"),
            sortSelectEl
          ),
          el("label", { className: "p4-control p4-toggle-label", htmlFor: pctId },
            pctCheckboxEl,
            "Show the share of cell lines with high spread (%)"
          ),
          toolbarMetaHost
        );

        tablePaneHost = el("div", { className: "p4-met-table-pane" });
        metInspectorHost = el("aside", {
          className: "p4-inspector-card p4-met-inspector",
          "aria-label": "Organ profile for the focus cancer",
        });
        const workspace = el("div", { className: "p4-met-workspace" }, tablePaneHost, metInspectorHost);
        bodyHost = el("div", { className: "p4-met-body" }, workspace);
        return el("div", { className: "p4-met-matrix-shell" }, toolbar, buildLegend(ctx.ui), bodyHost);
      }

      function renderMetInspector(rows, selectedDisease, focusDisease) {
        if (!metInspectorHost) return;
        const { el, badge, formatNum } = ctx.ui;
        const focusRow = findFocusRow(rows, ctx.data, focusDisease);

        if (!focusRow) {
          const quickTargets = METMAP_INSPECT_EXAMPLES
            .map((name) => rows.find((r) => r.cancerType === name))
            .filter(Boolean);
          const organ3dCard = buildOrgan3DPanel(null, focusDisease, 260);
          metInspectorHost.replaceChildren(
            el("div", { className: "p4-inspector-head" },
              el("div", null,
                el("p", { className: "p4-inspector-kicker" }, "Organ profile · MetMap 500"),
                el("h3", { className: "p4-inspector-title" }, `${focusDisease}: not in MetMap 500`)
              )
            ),
            el("p", { className: "p4-inspector-empty" },
              `No MetMap 500 group matches ${focusDisease}. Each group needs at least 5 tested cancer cell lines. No match means this study has no result for this label; it does not mean the score is zero. Try a cancer group that was tested:`
            ),
            el("div", { className: "p4-inspector-actions" },
              ...quickTargets.map((r) =>
                el("button", {
                  type: "button",
                  className: "cme-btn cme-btn-secondary",
                  onClick: () => ctx.state.set({ selectedDisease: r.cancerType }),
                }, `Show ${r.cancerType}`)
              ),
              selectedDisease ? el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => ctx.state.set({ selectedDisease: "" }),
              }, "Back to default") : null
            ),
            organ3dCard
          );
          return;
        }

        const strongest = getStrongestOrgan(focusRow);
        const all5Val = focusRow.potentials.all5;
        const all5Pct = focusRow.pctMet.all5;
        const organ3dCard = buildOrgan3DPanel(focusRow, focusDisease, 300);

        metInspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, selectedDisease ? "Organ profile · MetMap 500" : "Organ profile · default focus"),
              el("h3", { className: "p4-inspector-title" }, focusRow.cancerType)
            ),
            el("div", { className: "p4-inspector-badges" },
              badge(`${focusRow.nLines} cell lines tested in mice`, "verified")
            )
          ),
          organ3dCard,
          el("div", { className: "p4-kv-grid" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Organ with strongest spread"),
              el("strong", null, `${strongest.organ.label} · ${formatNum(strongest.value, 2)}`),
              el("small", null, `${strongest.pct}% of lines high`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Score across all five organs"),
              el("strong", null, formatNum(all5Val, 2)),
              el("small", null, `${all5Pct}% of lines high`)
            )
          ),
          buildOrganBars(ctx.ui, focusRow)
        );
      }

      function renderMatrixBody(rows, selectedDisease, focusDisease) {
        const { el, formatNum } = ctx.ui;
        const q = searchQuery.trim().toLowerCase();
        const filtered = q ? rows.filter((r) => r.cancerType.toLowerCase().includes(q)) : rows;
        let sorted = sortRows(filtered, sortKey);
        const focusRow = !q ? findFocusRow(sorted, ctx.data, focusDisease) : null;
        if (focusRow) {
          sorted = [focusRow, ...sorted.filter((r) => r !== focusRow)];
        }

        const matchCount = selectedDisease
          ? rows.filter((r) => ctx.data.matchDisease(r.cancerType, selectedDisease)).length
          : 0;
        renderFocusControls(selectedDisease, matchCount);

        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = `Showing ${sorted.length} of ${rows.length} groups`;
        }

        // The 3D canvas only depends on the cancer focus, so typing in the filter must not rebuild it.
        const inspectorKey = `${selectedDisease}|${focusDisease}`;
        if (inspectorKey !== lastInspectorKey) {
          lastInspectorKey = inspectorKey;
          renderMetInspector(rows, selectedDisease, focusDisease);
        }

        if (!sorted.length) {
          tablePaneHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, `No MetMap 500 cancer type matches "${searchQuery.trim()}".`),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                  renderDynamicBody();
                },
              }, "Clear filter")
            )
          );
          return;
        }

        const activeBtnCancer = (typeof document !== "undefined" && container.contains(document.activeElement))
          ? document.activeElement?.dataset?.cancerType || null
          : null;

        const thead = el("thead", null,
          el("tr", null,
            el("th", { scope: "col", className: "p4-sticky-col" }, "Cancer type"),
            ...ORGANS.map((o) => el("th", {
              scope: "col",
              "aria-sort": sortKey === o.key ? "descending" : null,
              className: sortKey === o.key ? "is-sorted" : null,
            }, o.key === "all5" ? "All 5" : o.label)),
            el("th", {
              scope: "col",
              title: "Number of cell lines tested in mice",
              "aria-sort": sortKey === "nLines" ? "descending" : null,
              className: sortKey === "nLines" ? "is-sorted" : null,
            }, "Lines")
          )
        );

        const tbody = el("tbody", null,
          ...sorted.map((row) => {
            const isMatch = Boolean(selectedDisease && ctx.data.matchDisease(row.cancerType, selectedDisease));
            const isPinned = Boolean(focusRow && row === focusRow);
            const rowClasses = [];
            if (isMatch) rowClasses.push("is-disease-match", "is-selected-row");
            if (isPinned) rowClasses.push("is-focus-pinned");
            return el("tr", { className: rowClasses.join(" ") },
              el("th", { scope: "row", className: "p4-sticky-col" },
                el("button", {
                  type: "button",
                  className: "p4-row-btn",
                  "aria-pressed": String(isMatch),
                  title: isMatch ? `Page is focused on ${row.cancerType}` : `Focus the whole page on ${row.cancerType}`,
                  dataset: { cancerType: row.cancerType },
                  onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
                },
                el("span", { className: "p4-row-label" }, row.cancerType),
                isPinned ? el("span", { className: "p4-row-pill" }, isMatch ? "Focus" : "Default focus") : null)
              ),
              ...ORGANS.map((o) => {
                const val = row.potentials[o.key];
                const pct = row.pctMet[o.key];
                const step = getClinicalBlueStep(val, formatNum);
                return el("td", {
                  className: "p4-heat-cell",
                  style: { backgroundColor: step.bg, color: step.fg },
                  title: `${row.cancerType} · ${o.label}: average spread score ${formatNum(val, 2)} on a log scale · ${pct}% of cell lines above −2 (high spread)`,
                },
                el("span", { className: "p4-heat-val" }, formatNum(val, 2)),
                showPctMet ? el("span", { className: "p4-heat-pct" }, `${pct}% high`) : null);
              }),
              el("td", { className: "p4-nlines-cell" }, String(row.nLines))
            );
          })
        );

        const tableScroll = el("div", {
          className: "p4-table-scroll",
          tabindex: "0",
          "aria-label": "MetMap 500 table of spread to organs in mice. Scroll sideways to see all columns.",
        }, el("table", { className: "p4-met-table" }, thead, tbody));

        const prevLeft = tablePaneHost.querySelector(".p4-table-scroll")?.scrollLeft || 0;
        tablePaneHost.replaceChildren(tableScroll);
        tableScroll.scrollLeft = prevLeft;

        if (activeBtnCancer) {
          const btn = tablePaneHost.querySelector(`button.p4-row-btn[data-cancer-type="${escapeAttr(activeBtnCancer)}"]`);
          btn?.focus?.({ preventScroll: true });
        }
      }

      function renderDynamicBody() {
        const rows = ctx.data?.metastasis?.rows || [];
        const selectedDisease = ctx.state?.get?.().selectedDisease || "";
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        renderSourceBrief(selectedDisease, focusDisease);
        renderMatrixBody(rows, selectedDisease, focusDisease);
      }

      const { el } = ctx.ui;
      rootEl = el("div", { className: "p4-module p4-met-module" });
      container.replaceChildren(rootEl);
      sourceBriefHost = buildSourceBriefShell();
      const crossDetails = el("details", { className: "p4-cross-source-details" },
        el("summary", null, "Compare the focused cancer across mouse spread, CRISPR, and drug estimates"),
        sourceBriefHost);
      rootEl.replaceChildren(
        el("section", { className: "p4-met-section", tabindex: "-1" }, buildHeader(), buildMatrixShell()),
        crossDetails
      );
      renderDynamicBody();

      return {
        update(nextCtx) {
          ctx = nextCtx;
          // The 3D canvas and matrix depend only on the cancer focus.
          if (ctx.changed?.includes("selectedDisease")) renderDynamicBody();
        },
        unmount() {
          disconnectOrganObserver();
          lastInspectorKey = null;
          viewYaw = DEFAULT_3D_YAW;
          viewPitch = DEFAULT_3D_PITCH;
          showBodyShell = true;
          selectedOrganKey = "";
          searchInputEl = null;
          sortSelectEl = null;
          pctCheckboxEl = null;
          focusSelectEl = null;
          cancerSelectEl = null;
          customOptionEl = null;
          canonicalOptions = [];
          sourceBriefHost = null;
          quickCancersHost = null;
          briefNoteHost = null;
          sourceGridHost = null;
          headerFocusHost = null;
          toolbarMetaHost = null;
          bodyHost = null;
          tablePaneHost = null;
          metInspectorHost = null;
          rootEl = null;
          container.replaceChildren();
        },
      };
    },
  });
})();
