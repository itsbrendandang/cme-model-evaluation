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
    { key: "all5", label: "All 5 organs" },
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
    const steps = el("div", { className: "p4-legend-steps" },
      ...CLINICAL_BLUE_RAMP.map(([bg, fg], idx) => {
        let cutoff;
        if (idx === 0) cutoff = `< ${formatNum(MET_BREAKS[0], 2)}`;
        else if (idx === MET_BREAKS.length) cutoff = `≥ ${formatNum(MET_BREAKS[idx - 1], 2)}`;
        else cutoff = `${formatNum(MET_BREAKS[idx - 1], 2)} to ${formatNum(MET_BREAKS[idx], 2)}`;
        return el("span", {
          className: "p4-legend-step",
          style: { backgroundColor: bg, color: fg },
        }, `${MET_TIER_NAMES[idx]} (${cutoff})`);
      })
    );
    return el("div", { className: "p4-legend", dataset: { p4MetLegend: "true" } },
      el("p", { className: "p4-legend-disclosure" },
        "Mouse metastasis strength (log₁₀ scale — closer to 0 means stronger organ spread; ≥ −2.00 marks high spread):"
      ),
      steps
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
          el("strong", null, o.key === "all5" ? "All 5 organs" : o.label),
          el("span", { className: "p4-organ-bar-pct" }, `${pct}% high`)
        ),
        el("div", {
          className: "p4-organ-track",
          role: "img",
          "aria-label": `${o.label}: mean log10 score ${formatNum(val, 2)}, ${pct}% reaching high spread`,
        },
        el("span", {
          className: "p4-organ-fill",
          style: {
            display: "block",
            width: `${pctWidth.toFixed(1)}%`,
            backgroundColor: step.bg,
            border: "1px solid rgba(15, 41, 66, 0.16)",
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
      el("div", { className: "p4-organ-axis" },
        el("span", null, "−4.00 (lowest)"),
        el("span", null, "−2.00 (high spread cutoff)"),
        el("span", null, "0.00 (strongest)")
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
    title: "MetMap 500 Organ Tropism",
    slot: "summary",
    category: "Metastasis",
    variants: [
      { id: "organ-matrix", label: "Organ Potential Matrix" },
      { id: "cancer-profile", label: "Focus Disease Organ Profile" },
    ],
    defaultVariant: "organ-matrix",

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
      let renderedVariant = null;
      let renderedPrototypeId = null;

      function disconnectOrganObserver() {
        if (activeOrganObserver && typeof activeOrganObserver.disconnect === "function") {
          activeOrganObserver.disconnect();
        }
        activeOrganObserver = null;
      }

      function buildOrgan3DPanel(focusRow, focusDisease, heightPx = 250) {
        const { el, badge, formatNum } = ctx.ui;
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
            ? `Interactive 3D HuBMAP reference organs colored by mouse MetMap 500 spread for ${focusRow.cancerType}. Drag or use arrow keys to rotate; click an organ pill or click an organ to inspect.`
            : `Interactive 3D HuBMAP reference organs. ${focusDisease} is not documented in MetMap 500; drag or use arrow keys to rotate.`,
        });
        stageWrap.appendChild(canvas);

        const readoutHost = el("div", { className: "p4-organ3d-readout", "aria-live": "polite" });
        const pillRefs = new Map();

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
          if (!focusRow) {
            readoutHost.textContent = `${focusDisease}: Not documented in MetMap 500 (missing coverage is not zero).`;
            return;
          }
          const target = selectedOrganKey
            ? (INDIVIDUAL_ORGANS.find((o) => o.key === selectedOrganKey) || strongest.organ)
            : strongest.organ;
          const val = focusRow.potentials[target.key];
          const pct = focusRow.pctMet[target.key];
          const prefix = selectedOrganKey ? "Selected organ" : "Strongest organ";
          readoutHost.textContent = `${prefix}: ${target.label} · ${formatNum(val, 2)} log₁₀ · ${pct}% high spread · ${focusRow.nLines} cell lines tested`;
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
          ctx2d.fillStyle = "#FFFFFF";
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
                stroke: `rgba(${Math.max(0, rCol - 18)},${Math.max(0, gCol - 18)},${Math.max(0, bCol - 18)},${isDimmed ? 0.14 : 0.45})`,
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

        // Pointer drag-to-rotate + click hit-test
        let dragState = null;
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
            draw3D();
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
        canvas.addEventListener("keydown", (ev) => {
          if (ev.key === "ArrowLeft") {
            ev.preventDefault();
            viewYaw -= 0.18;
            draw3D();
          } else if (ev.key === "ArrowRight") {
            ev.preventDefault();
            viewYaw += 0.18;
            draw3D();
          } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            viewPitch = Math.max(-0.95, viewPitch - 0.14);
            draw3D();
          } else if (ev.key === "ArrowDown") {
            ev.preventDefault();
            viewPitch = Math.min(0.95, viewPitch + 0.14);
            draw3D();
          } else if (ev.key === "r" || ev.key === "R" || ev.key === "0") {
            ev.preventDefault();
            viewYaw = DEFAULT_3D_YAW;
            viewPitch = DEFAULT_3D_PITCH;
            draw3D();
          }
        });

        const bodyCheckbox = el("input", {
          id: bodyId,
          type: "checkbox",
          checked: showBodyShell,
          "aria-label": "Show reference upper-body outline",
          onChange: (ev) => {
            showBodyShell = Boolean(ev.target.checked);
            draw3D();
          },
        });

        const presets = [
          { label: "Front", aria: "Rotate 3D organs to front 3/4 view", yaw: DEFAULT_3D_YAW, pitch: DEFAULT_3D_PITCH },
          { label: "Side", aria: "Rotate 3D organs to side view", yaw: Math.PI / 2, pitch: 0.05 },
          { label: "Back", aria: "Rotate 3D organs to back view", yaw: Math.PI, pitch: 0.06 },
          { label: "Reset", aria: "Reset 3D organ angle and spotlight", yaw: DEFAULT_3D_YAW, pitch: DEFAULT_3D_PITCH, resetOrgan: true },
        ];

        const toolbar = el("div", { className: "p4-organ3d-toolbar" },
          el("div", { className: "p4-organ3d-angles", role: "group", "aria-label": "3D organ camera presets" },
            ...presets.map((p) =>
              el("button", {
                type: "button",
                className: "p4-organ3d-btn",
                "aria-label": p.aria,
                onClick: () => {
                  viewYaw = p.yaw;
                  viewPitch = p.pitch;
                  if (p.resetOrgan) selectedOrganKey = "";
                  updateOrganReadoutAndPills();
                  draw3D();
                },
              }, p.label)
            )
          ),
          el("label", { className: "p4-toggle-label p4-organ3d-body-toggle", htmlFor: bodyId },
            bodyCheckbox,
            "Body outline"
          )
        );

        const pills = el("div", { className: "p4-organ3d-pills", role: "group", "aria-label": "Spotlight organ in 3D view" },
          ...INDIVIDUAL_ORGANS.map((o) => {
            const info = organColorInfo(o.key);
            const btn = el("button", {
              type: "button",
              className: "p4-organ3d-pill",
              "aria-pressed": String(selectedOrganKey === o.key),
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
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => draw3D());
        } else {
          draw3D();
        }
        if (typeof ResizeObserver === "function") {
          activeOrganObserver = new ResizeObserver(() => draw3D());
          activeOrganObserver.observe(stageWrap);
        }

        return el("section", {
          className: "p4-organ3d-card",
          dataset: { p4Organ3d: "true" },
          "aria-label": "3D reference organs colored by MetMap 500 spread",
        },
        el("div", { className: "p4-organ3d-head" },
          el("strong", null, "3D Organ Map (MetMap 500)"),
          badge(focusRow ? focusRow.cancerType : "Not documented", focusRow ? "info" : "unknown")
        ),
        stageWrap,
        toolbar,
        pills,
        readoutHost,
        el("p", { className: "p4-organ3d-credit" },
          "3D reference anatomy: HuBMAP Human Reference Atlas (CC BY 4.0). Shows mouse MetMap 500 scores — not an individual patient scan."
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
          "aria-label": "Select cancer type for Screening & Maps overview",
          onChange: (ev) => ctx.state.set({ selectedDisease: ev.target.value }),
        },
        el("option", { value: "" }, "Ewing Sarcoma (default focus)"),
        ...canonicalOptions.map((d) => el("option", { value: d }, d)));

        quickCancersHost = el("div", {
          className: "p4-quick-cancers",
          role: "group",
          "aria-label": "Quick cancer selection",
        });

        const switcher = el("div", { className: "p4-cancer-switcher" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: cancerSelectId }, "Selected cancer type"),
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
            }, "Reset focus")
          );
        }
        quickCancersHost.replaceChildren(...pillNodes);

        briefNoteHost.textContent = `Showing three separate sources for ${focusDisease}. Mouse measurements, lab cell-line CRISPR screens, and computer drug predictions answer different questions and are never combined into one score.`;

        const metRows = ctx.data?.metastasis?.rows || [];
        const metRow = findFocusRow(metRows, ctx.data, focusDisease);
        const metStrongest = metRow ? getStrongestOrgan(metRow) : null;
        const metCard = el("article", { className: "p4-source-card", dataset: { source: "metmap" } },
          badge("Measured in mice · MetMap 500", "verified"),
          el("h3", null, "Organ Metastasis Potential"),
          metRow
            ? el("p", { className: "p4-source-value" }, `${metStrongest.organ.label} · ${formatNum(metStrongest.value, 2)}`)
            : el("p", { className: "p4-source-value is-missing" }, "Not documented"),
          el("p", { className: "p4-source-meta" },
            metRow
              ? `${metRow.nLines} cell lines tested (≥ 5 required) · Overall all-5 score: ${formatNum(metRow.potentials.all5, 2)} (${metRow.pctMet.all5}% high spread)`
              : `No MetMap 500 group matches ${focusDisease} (requires ≥ 5 solid-tumor cell lines). Missing coverage is not zero.`
          ),
          el("p", { className: "p4-source-caveat" },
            metRow
              ? "Closer to 0 means stronger spread in mice; not a clinical prognosis."
              : "Explore all 26 available solid-tumor groups below."
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const sec = rootEl?.querySelector(".p4-met-section");
              sec?.scrollIntoView?.({ behavior: "smooth", block: "start" });
              sec?.focus?.({ preventScroll: true });
            },
          }, "View organ map")
        );

        const embModels = ctx.data?.embedding?.models || [];
        const auditModels = ctx.data?.audit?.models || [];
        const matchedEmb = embModels.filter((m) => ctx.data.matchDisease(m.disease, focusDisease));
        const mappedCount = matchedEmb.length;
        const peddepCount = matchedEmb.filter((m) => m.inPeddep).length;
        const catalogCount = matchedEmb.filter((m) => m.inCatalog).length;
        const unmapped = auditModels.filter((m) => !m.mapped && ctx.data.matchDisease(m.disease, focusDisease));
        const crisprCard = el("article", { className: "p4-source-card", dataset: { source: "crispr" } },
          badge("Measured in cell lines · DepMap 26Q1", "info"),
          el("h3", null, "CRISPR Gene Dependency"),
          mappedCount > 0
            ? el("p", { className: "p4-source-value" }, `${mappedCount} mapped cell line${mappedCount === 1 ? "" : "s"}`)
            : el("p", { className: "p4-source-value is-missing" }, "Not documented under this label"),
          el("p", { className: "p4-source-meta" },
            mappedCount > 0
              ? `${peddepCount} in PedDep 2021 · ${catalogCount} in verified catalog${unmapped.length ? ` · +${unmapped.length} archival 20Q1 (${unmapped.map((u) => u.name).join(", ")})` : ""}`
              : `No mapped DepMap 26Q1 cell lines matched "${focusDisease}" directly${unmapped.length ? ` (${unmapped.length} archival 20Q1 line${unmapped.length === 1 ? "" : "s"}: ${unmapped.map((u) => u.name).join(", ")})` : ""}. Missing coverage is not zero — explore all ${embModels.length.toLocaleString()} lines by lineage below.`
          ),
          el("p", { className: "p4-source-caveat" },
            mappedCount > 0
              ? "Pooled Chronos viability in lab cell lines; 79 of 82 PedDep 2021 lines have 26Q1 coordinates."
              : "79 of 82 PedDep 2021 lines are mapped in 26Q1; 3 archival 20Q1 lines lack coordinates."
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const target = typeof document !== "undefined" ? document.querySelector(".cme-feat-p4-dependency-map") : null;
              target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
            },
          }, "View CRISPR map")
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
          el("h3", null, "Predicted Drug Sensitivity"),
          topDrug
            ? el("p", { className: "p4-source-value" }, `${topDrug.drug} · ${formatNum(topDrug.z, 2)} z`)
            : el("p", { className: "p4-source-value is-missing" }, "Not documented"),
          el("p", { className: "p4-source-meta" },
            topDrug
              ? `Most responsive of ${drugs.length} drugs (negative = stronger predicted effect): ${top3Drugs.map((x) => `${x.drug} (${formatNum(x.z, 2)})`).join(", ")} · Held-out Spearman ≥ 0.3`
              : "No matching cancer group in the 24×25 GDSC2 v8.5 virtual screen. Missing coverage is not zero."
          ),
          el("p", { className: "p4-source-caveat" },
            topDrug
              ? "Computer prediction in cell lines — not measured per patient or validated for clinical care."
              : "These model predictions are not measured per patient."
          ),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary p4-jump-btn",
            onClick: () => {
              const target = typeof document !== "undefined" ? document.querySelector(".cme-feat-p4-drug-heatmap") : null;
              target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
            },
          }, "View drug heatmap")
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
            "How strongly cancer cell lines colonized five organs in mice. Scores closer to 0 mean stronger spread; each cancer group requires at least 5 tested cell lines."
          )
        );
      }

      function renderFocusControls(selectedDisease, matchCount) {
        if (!headerFocusHost) return;
        const { el, badge } = ctx.ui;
        const nodes = [];
        if (selectedDisease) {
          const matchText = typeof matchCount === "number"
            ? (matchCount === 0 ? " (Not documented in MetMap 500)" : ` (${matchCount} match${matchCount === 1 ? "" : "es"})`)
            : "";
          nodes.push(
            badge(`Disease focus: ${selectedDisease}${matchText}`, matchCount === 0 ? "unknown" : "info"),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary p4-clear-focus-btn",
              onClick: () => ctx.state.set({ selectedDisease: "" }),
            }, "Clear disease focus")
          );
        } else {
          nodes.push(
            el("span", { className: "p4-focus-hint" }, "Click a cancer type to sync global disease focus.")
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
        el("option", { value: "all5", selected: sortKey === "all5" }, "All 5 organs (highest)"),
        el("option", { value: "brain", selected: sortKey === "brain" }, "Brain score (highest)"),
        el("option", { value: "lung", selected: sortKey === "lung" }, "Lung score (highest)"),
        el("option", { value: "liver", selected: sortKey === "liver" }, "Liver score (highest)"),
        el("option", { value: "bone", selected: sortKey === "bone" }, "Bone score (highest)"),
        el("option", { value: "kidney", selected: sortKey === "kidney" }, "Kidney score (highest)"),
        el("option", { value: "nLines", selected: sortKey === "nLines" }, "Cell lines tested (highest)"),
        el("option", { value: "cancerType", selected: sortKey === "cancerType" }, "Cancer type (A–Z)"));

        pctCheckboxEl = el("input", {
          id: pctId,
          type: "checkbox",
          checked: showPctMet,
          "aria-label": "Show percentage reaching high spread (at or above minus 2) inline",
          onChange: (ev) => {
            showPctMet = Boolean(ev.target.checked);
            renderDynamicBody();
          },
        });

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: searchId }, "Filter"),
            searchInputEl
          ),
          el("div", { className: "p4-control" },
            el("label", { htmlFor: sortId }, "Sort"),
            sortSelectEl
          ),
          el("label", { className: "p4-control p4-toggle-label", htmlFor: pctId },
            pctCheckboxEl,
            "Show % reaching high spread (≥ −2)"
          ),
          toolbarMetaHost
        );

        tablePaneHost = el("div", { className: "p4-met-table-pane" });
        metInspectorHost = el("aside", {
          className: "p4-inspector-card p4-met-inspector",
          "aria-label": "Focused MetMap 500 organ profile",
        });
        const workspace = el("div", { className: "p4-met-workspace" }, tablePaneHost, metInspectorHost);
        bodyHost = el("div", { className: "p4-met-body" }, workspace);
        return el("div", { className: "p4-met-matrix-shell" }, toolbar, buildLegend(ctx.ui), bodyHost);
      }

      function buildProfileShell() {
        const { el } = ctx.ui;
        const selectId = ctx.uid("met-focus-select");
        const rows = ctx.data?.metastasis?.rows || [];

        focusSelectEl = el("select", {
          id: selectId,
          className: "p4-focus-select",
          "aria-label": "Select MetMap 500 cancer type to inspect",
          onChange: (ev) => {
            ctx.state.set({ selectedDisease: ev.target.value });
          },
        },
        el("option", { value: "" }, "— Choose a MetMap 500 group —"),
        ...rows.map((r) =>
          el("option", { value: r.cancerType }, `${r.cancerType} (n=${r.nLines})`)
        ));

        toolbarMetaHost = el("span", { className: "p4-stat-chip p4-toolbar-count", "aria-live": "polite" });

        const toolbar = el("div", { className: "p4-toolbar" },
          el("div", { className: "p4-control" },
            el("label", { htmlFor: selectId }, "Inspect MetMap group"),
            focusSelectEl
          ),
          toolbarMetaHost
        );

        tablePaneHost = null;
        metInspectorHost = null;
        bodyHost = el("div", { className: "p4-met-body" });
        return el("div", { className: "p4-met-profile-shell" }, toolbar, buildLegend(ctx.ui), bodyHost);
      }

      function renderMetInspector(rows, selectedDisease, focusDisease) {
        if (!metInspectorHost) return;
        const { el, badge, formatNum } = ctx.ui;
        const focusRow = findFocusRow(rows, ctx.data, focusDisease);

        if (!focusRow) {
          const quickTargets = METMAP_INSPECT_EXAMPLES
            .map((name) => rows.find((r) => r.cancerType === name))
            .filter(Boolean);
          const organ3dCard = buildOrgan3DPanel(null, focusDisease, 235);
          metInspectorHost.replaceChildren(
            el("div", { className: "p4-inspector-head" },
              el("div", null,
                el("p", { className: "p4-inspector-kicker" }, "MetMap 500 Organ Profile"),
                el("h3", { className: "p4-inspector-title" }, "Not documented in MetMap 500")
              )
            ),
            el("p", { className: "p4-inspector-empty" },
              `No MetMap 500 cohort matches "${focusDisease}" (requires ≥ 5 solid-tumor cell lines). Missing coverage is not zero.`
            ),
            organ3dCard,
            el("div", { className: "p4-inspector-actions" },
              ...quickTargets.map((r) =>
                el("button", {
                  type: "button",
                  className: "cme-btn cme-btn-secondary",
                  onClick: () => ctx.state.set({ selectedDisease: r.cancerType }),
                }, `Inspect ${r.cancerType}`)
              ),
              selectedDisease ? el("button", {
                type: "button",
                className: "cme-btn cme-btn-primary",
                onClick: () => ctx.state.set({ selectedDisease: "" }),
              }, "Reset focus") : null
            )
          );
          return;
        }

        const strongest = getStrongestOrgan(focusRow);
        const all5Val = focusRow.potentials.all5;
        const all5Pct = focusRow.pctMet.all5;
        const organ3dCard = buildOrgan3DPanel(focusRow, focusDisease, 250);

        metInspectorHost.replaceChildren(
          el("div", { className: "p4-inspector-head" },
            el("div", null,
              el("p", { className: "p4-inspector-kicker" }, selectedDisease ? "Active disease focus · MetMap 500" : "Default focus · MetMap 500"),
              el("h3", { className: "p4-inspector-title" }, focusRow.cancerType)
            ),
            el("div", { className: "p4-inspector-badges" },
              badge(`${focusRow.nLines} cell lines (≥ 5)`, "verified"),
              badge(`Strongest: ${strongest.organ.label} (${formatNum(strongest.value, 2)})`, "info")
            )
          ),
          organ3dCard,
          el("div", { className: "p4-kv-grid" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Strongest organ"),
              el("strong", null, `${strongest.organ.label} · ${formatNum(strongest.value, 2)}`),
              el("small", null, `${strongest.pct}% high spread`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Overall (all 5 organs)"),
              el("strong", null, formatNum(all5Val, 2)),
              el("small", null, `${all5Pct}% high spread`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Cell lines tested"),
              el("strong", null, `${focusRow.nLines} cell lines`),
              el("small", null, "≥ 5 required")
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

        renderMetInspector(rows, selectedDisease, focusDisease);

        if (!sorted.length) {
          tablePaneHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("p", null, `No MetMap 500 cancer types matched "${searchQuery.trim()}".`),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => {
                  searchQuery = "";
                  if (searchInputEl) searchInputEl.value = "";
                  renderDynamicBody();
                },
              }, "Reset search")
            )
          );
          return;
        }

        const activeBtnCancer = (typeof document !== "undefined" && container.contains(document.activeElement))
          ? document.activeElement?.dataset?.cancerType || null
          : null;

        const thead = el("thead", null,
          el("tr", null,
            el("th", { scope: "col", className: "p4-sticky-col" }, "Cancer Type"),
            ...ORGANS.map((o) => el("th", { scope: "col" }, o.label)),
            el("th", { scope: "col" }, "Cell lines (n)")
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
                  dataset: { cancerType: row.cancerType },
                  onClick: () => ctx.state.set({ selectedDisease: row.cancerType }),
                },
                el("span", null, row.cancerType),
                isPinned ? el("span", { className: "p4-row-pill" }, "Focused") : null)
              ),
              ...ORGANS.map((o) => {
                const val = row.potentials[o.key];
                const pct = row.pctMet[o.key];
                const step = getClinicalBlueStep(val, formatNum);
                return el("td", {
                  className: "p4-heat-cell",
                  style: { backgroundColor: step.bg, color: step.fg },
                  title: `${row.cancerType} · ${o.label}: ${formatNum(val, 2)} log₁₀ (${pct}% reaching high spread ≥ −2)`,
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
          "aria-label": "MetMap 500 organ metastatic potential matrix",
        }, el("table", { className: "p4-met-table" }, thead, tbody));

        tablePaneHost.replaceChildren(tableScroll);

        if (activeBtnCancer) {
          const btn = tablePaneHost.querySelector(`button.p4-row-btn[data-cancer-type="${escapeAttr(activeBtnCancer)}"]`);
          btn?.focus?.({ preventScroll: true });
        }
      }

      function renderProfileBody(rows, selectedDisease, focusDisease) {
        const { el, badge, formatNum } = ctx.ui;
        const matchedRow = findFocusRow(rows, ctx.data, focusDisease);

        renderFocusControls(selectedDisease, matchedRow ? 1 : 0);

        if (focusSelectEl) {
          focusSelectEl.value = matchedRow ? matchedRow.cancerType : "";
        }
        if (toolbarMetaHost) {
          toolbarMetaHost.textContent = matchedRow
            ? `Showing ${matchedRow.cancerType} (n=${matchedRow.nLines})`
            : `No exact MetMap match for "${focusDisease}"`;
        }

        if (!matchedRow) {
          const sampleRows = rows.slice(0, 3);
          bodyHost.replaceChildren(
            el("div", { className: "p4-empty-notice" },
              el("h3", null, `No MetMap 500 row matched "${focusDisease}"`),
              el("p", null, "MetMap 500 covers 26 solid-tumor groups with at least 5 cell lines per group. Choose a listed MetMap 500 cancer type from the switcher above or inspect a representative group below:"),
              el("div", { className: "p4-empty-actions" },
                ...sampleRows.map((r) =>
                  el("button", {
                    type: "button",
                    className: "cme-btn cme-btn-secondary",
                    onClick: () => ctx.state.set({ selectedDisease: r.cancerType }),
                  }, `Inspect ${r.cancerType}`)
                ),
                selectedDisease ? el("button", {
                  type: "button",
                  className: "cme-btn cme-btn-primary",
                  onClick: () => ctx.state.set({ selectedDisease: "" }),
                }, "Clear disease focus (default to Ewing's Sarcoma)") : null
              )
            )
          );
          return;
        }

        const strongest = getStrongestOrgan(matchedRow);
        const all5Val = matchedRow.potentials.all5;
        const all5Pct = matchedRow.pctMet.all5;
        const organ3dCard = buildOrgan3DPanel(matchedRow, focusDisease, 290);

        const profileDetails = el("div", { className: "p4-profile-details" },
          el("div", { className: "p4-kv-grid p4-profile-summary" },
            el("div", { className: "p4-kv-item" },
              el("span", null, "Strongest organ"),
              el("strong", null, `${strongest.organ.label} · ${formatNum(strongest.value, 2)}`),
              el("small", null, `${strongest.pct}% high spread`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Overall (all 5 organs)"),
              el("strong", null, formatNum(all5Val, 2)),
              el("small", null, `${all5Pct}% high spread`)
            ),
            el("div", { className: "p4-kv-item" },
              el("span", null, "Cell lines tested"),
              el("strong", null, `${matchedRow.nLines} cell lines`),
              el("small", null, "Meets ≥ 5 cell line minimum")
            )
          ),
          buildOrganBars(ctx.ui, matchedRow)
        );

        const profileCard = el("section", {
          className: "p4-profile-card",
          "aria-label": `Organ profile for ${matchedRow.cancerType}`,
        },
        el("div", { className: "p4-profile-head" },
          el("div", null,
            el("p", { className: "p4-profile-kicker" }, selectedDisease ? "Active disease focus" : "Default focus disease (Ewing Sarcoma)"),
            el("h3", { className: "p4-profile-title" }, matchedRow.cancerType)
          ),
          el("div", { className: "p4-profile-badges" },
            badge(`n_lines = ${matchedRow.nLines} (≥ 5)`, "verified"),
            badge(`Strongest organ: ${strongest.organ.label} (${formatNum(strongest.value, 2)})`, "info")
          )
        ),
        organ3dCard
          ? el("div", { className: "p4-profile-grid" }, organ3dCard, profileDetails)
          : profileDetails);

        bodyHost.replaceChildren(profileCard);
      }

      function renderDynamicBody() {
        const rows = ctx.data?.metastasis?.rows || [];
        const selectedDisease = ctx.state?.get?.().selectedDisease || "";
        const focusDisease = ctx.data.resolveFocusDisease(selectedDisease);
        if (renderedPrototypeId === "p4_discovery_studio") {
          renderSourceBrief(selectedDisease, focusDisease);
        }
        if (renderedVariant === "cancer-profile") {
          renderProfileBody(rows, selectedDisease, focusDisease);
        } else {
          renderMatrixBody(rows, selectedDisease, focusDisease);
        }
      }

      function buildForVariant(variant) {
        renderedVariant = variant === "cancer-profile" ? "cancer-profile" : "organ-matrix";
        renderedPrototypeId = ctx.prototypeId || "";
        const shell = renderedVariant === "cancer-profile" ? buildProfileShell() : buildMatrixShell();
        const metSection = el("section", { className: "p4-met-section", tabindex: "-1" }, buildHeader(), shell);
        if (renderedPrototypeId === "p4_discovery_studio") {
          sourceBriefHost = buildSourceBriefShell();
          rootEl.replaceChildren(sourceBriefHost, metSection);
        } else {
          sourceBriefHost = null;
          cancerSelectEl = null;
          customOptionEl = null;
          canonicalOptions = [];
          quickCancersHost = null;
          briefNoteHost = null;
          sourceGridHost = null;
          rootEl.replaceChildren(metSection);
        }
        renderDynamicBody();
      }

      const { el } = ctx.ui;
      rootEl = el("div", { className: "p4-module p4-met-module" });
      container.replaceChildren(rootEl);
      buildForVariant(ctx.variant);

      return {
        update(nextCtx) {
          ctx = nextCtx;
          const nextVariant = ctx.variant === "cancer-profile" ? "cancer-profile" : "organ-matrix";
          const nextPrototypeId = ctx.prototypeId || "";
          if (nextVariant !== renderedVariant || nextPrototypeId !== renderedPrototypeId) {
            buildForVariant(nextVariant);
          } else {
            renderDynamicBody();
          }
        },
        unmount() {
          disconnectOrganObserver();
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

    validate(ctx) {
      const met = ctx?.data?.metastasis;
      if (!met || !Array.isArray(met.rows) || met.rows.length !== 26) {
        return { ok: false, reason: `Expected 26 MetMap 500 rows, found ${met?.rows?.length ?? 0}.` };
      }
      const organKeys = ["brain", "lung", "liver", "bone", "kidney", "all5"];
      for (const row of met.rows) {
        if (!Number.isFinite(row.nLines) || row.nLines < 5) {
          return { ok: false, reason: `Invalid nLines (${row.nLines}) for '${row.cancerType}' (expected >= 5).` };
        }
        for (const k of organKeys) {
          if (!Number.isFinite(row.potentials?.[k]) || !Number.isFinite(row.pctMet?.[k])) {
            return { ok: false, reason: `Non-finite MetMap value for '${row.cancerType}' (${k}).` };
          }
        }
      }

      if (ctx.host) {
        const mod = ctx.host.querySelector(".p4-met-module");
        if (!mod || !mod.textContent.trim()) {
          return { ok: false, reason: "Missing or empty .p4-met-module DOM." };
        }
        const steps = mod.querySelectorAll(".p4-legend .p4-legend-step");
        if (steps.length !== 5) {
          return { ok: false, reason: `Expected 5 legend steps, found ${steps.length}.` };
        }
        if (ctx.variant === "cancer-profile") {
          const hasProfile = Boolean(mod.querySelector(".p4-profile-card .p4-organ-bars"));
          const hasEmpty = Boolean(mod.querySelector(".p4-empty-notice"));
          if (!hasProfile && !hasEmpty) {
            return { ok: false, reason: "cancer-profile variant missing .p4-profile-card (.p4-organ-bars) or .p4-empty-notice." };
          }
        } else {
          const trCount = mod.querySelectorAll(".p4-met-table tbody tr").length;
          if (trCount !== 26) {
            return { ok: false, reason: `Expected 26 rows in .p4-met-table, rendered ${trCount}.` };
          }
        }
      }

      return { ok: true };
    },
  });
})();
