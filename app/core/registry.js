(() => {
  "use strict";

  const STORAGE_KEY = "cme.workbench.state.v4";
  const prototypes = new Map();
  const features = new Map();
  const listeners = new Set();
  let mountSeq = 0;

  const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const BOOL_PROPS = new Set(["disabled", "hidden", "checked", "selected", "readOnly", "required", "multiple", "open"]);

  function appendChildren(node, children) {
    for (const child of children) {
      if (child === undefined || child === null || typeof child === "boolean") continue;
      if (Array.isArray(child)) appendChildren(node, child);
      else if (typeof child === "object" && child.nodeType) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
    return node;
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(isPlainObject(attrs) ? attrs : {})) {
      if (val === undefined || val === null || val === false) continue;
      if (key === "className" || key === "class") node.className = String(val);
      else if (key === "htmlFor" || key === "for") node.htmlFor = String(val);
      else if (key === "dataset" && isPlainObject(val)) {
        for (const [dk, dv] of Object.entries(val)) if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
      } else if (key === "style") {
        if (typeof val === "string") node.setAttribute("style", val);
        else if (isPlainObject(val)) Object.assign(node.style, val);
      } else if (key.startsWith("on") && typeof val === "function") node.addEventListener(key.slice(2).toLowerCase(), val);
      else if (key === "value") node.value = String(val);
      else if (key === "textContent") node.textContent = String(val);
      else if (BOOL_PROPS.has(key)) {
        node[key] = Boolean(val);
        if (val === true) node.setAttribute(key, "");
      } else node.setAttribute(key, val === true ? "" : String(val));
    }
    return appendChildren(node, children);
  }

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, val] of Object.entries(isPlainObject(attrs) ? attrs : {})) {
      if (val === undefined || val === null || val === false) continue;
      if (key === "className") node.setAttribute("class", String(val));
      else if (key.startsWith("on") && typeof val === "function") node.addEventListener(key.slice(2).toLowerCase(), val);
      else if (key === "textContent") node.textContent = String(val);
      else node.setAttribute(key, String(val));
    }
    return appendChildren(node, children);
  }

  // A small set of Lucide icons (ISC License), drawn inline so no icon font or request is needed.
  const ICONS = {
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    table: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    scatter: '<circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="18.5" cy="5.5" r=".5" fill="currentColor"/><circle cx="11.5" cy="11.5" r=".5" fill="currentColor"/><circle cx="7.5" cy="16.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="14.5" r=".5" fill="currentColor"/><path d="M3 3v16a2 2 0 0 0 2 2h16"/>',
    pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
    flask: '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
    columns: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
    book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    panelLeft: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
    panelRight: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
    maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
  };

  function icon(name, size = 16) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [key, val] of Object.entries({
      class: "cme-icon", viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
      "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false",
    })) svg.setAttribute(key, String(val));
    svg.innerHTML = ICONS[name] || "";
    return svg;
  }

  const badge = (text, tone = "info") => el("span", {className: "cme-badge", dataset: {tone}}, text);

  const link = (text, href) => el("a", {className: "cme-external-link", href, target: "_blank", rel: "noopener noreferrer"}, text);

  function formatNum(value, decimals = 2) {
    const num = Number(value);
    if (value === null || value === undefined || value === "" || !Number.isFinite(num)) return "—";
    const fixed = num.toFixed(decimals).replace(/^-(0(?:\.0+)?)$/, "$1");
    return fixed.startsWith("-") ? "−" + fixed.slice(1) : fixed;
  }

  function escapeCsvCell(value) {
    const raw = String(value ?? "");
    const safe = /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  }

  function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
    if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return false;
    const url = URL.createObjectURL(new Blob([text], {type: mime}));
    const anchor = el("a", {href: url, download: filename, hidden: true});
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }

  async function copyText(text) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Clipboard API can be unavailable in restricted contexts.
    }
    return false;
  }

  function requireStrings(def, keys, label) {
    if (!isPlainObject(def)) throw new Error(`${label} definition must be an object.`);
    for (const key of keys) {
      if (typeof def[key] !== "string" || !def[key].trim()) throw new Error(`${label} missing required string field '${key}'.`);
    }
  }

  function registerPrototype(def) {
    requireStrings(def, ["id", "shortLabel", "name", "tagline", "layout", "evidenceDisclaimer"], "Prototype");
    if (!Array.isArray(def.slots) || !def.slots.length) throw new Error(`Prototype '${def.id}' must define at least one slot.`);
    if (!Array.isArray(def.defaultFeatures)) throw new Error(`Prototype '${def.id}' must define defaultFeatures.`);
    prototypes.set(def.id, def);
    return def;
  }

  function registerFeature(def) {
    requireStrings(def, ["id", "prototype", "title", "slot"], "Feature");
    if (typeof def.mount !== "function") throw new Error(`Feature '${def.id}' must provide mount(container, ctx).`);
    features.set(def.id, def);
    return def;
  }

  const getPrototype = (id) => prototypes.get(id) || null;
  const listPrototypes = () => Array.from(prototypes.values());
  const getFeature = (id) => features.get(id) || null;
  const listFeatures = (filter) => Array.from(features.values())
    .filter((item) => !filter?.prototype || item.prototype === filter.prototype);

  let state = {
    activePrototype: "p5_local_copilot_hub",
    view: "",
    inspectorOpen: false,
    sidebarCollapsed: false,
    selectedDisease: "",
    selectedModelId: "ACH-000424",
    shortlist: ["ACH-000424"],
  };

  function hydrateState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (isPlainObject(saved)) {
        if (typeof saved.activePrototype === "string" && saved.activePrototype) state.activePrototype = saved.activePrototype;
        if (typeof saved.view === "string") state.view = saved.view;
        if (typeof saved.inspectorOpen === "boolean") state.inspectorOpen = saved.inspectorOpen;
        if (typeof saved.sidebarCollapsed === "boolean") state.sidebarCollapsed = saved.sidebarCollapsed;
        if (typeof saved.selectedDisease === "string") state.selectedDisease = saved.selectedDisease;
        if (typeof saved.selectedModelId === "string" && saved.selectedModelId) state.selectedModelId = saved.selectedModelId;
        if (Array.isArray(saved.shortlist)) state.shortlist = [...new Set(saved.shortlist.filter((x) => typeof x === "string"))];
      }
    } catch {
      // Ignore storage errors in sandboxed/private modes.
    }
    const rawHash = typeof location !== "undefined" ? location.hash.slice(1) : "";
    if (rawHash.includes("=")) {
      const params = new URLSearchParams(rawHash);
      if (params.get("view")) state.view = params.get("view");
      if (params.get("proto")) {
        state.activePrototype = params.get("proto");
        if (!params.get("view")) state.view = "";
      }
      if (params.get("disease") !== null) state.selectedDisease = params.get("disease");
      if (params.get("model")) state.selectedModelId = params.get("model");
    } else if (/^p[1-9]_/.test(rawHash)) {
      state.activePrototype = rawHash;
      state.view = "";
    }
  }

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage unavailable.
    }
    try {
      // The address carries the place and the selection, so a copied link reopens the same view.
      const params = new URLSearchParams(state.view ? {view: state.view} : {proto: state.activePrototype});
      if (state.selectedDisease) params.set("disease", state.selectedDisease);
      if (state.selectedModelId) params.set("model", state.selectedModelId);
      const nextHash = "#" + params.toString();
      if (location.hash !== nextHash) {
        const current = new URLSearchParams(location.hash.slice(1));
        const place = (q) => q.get("view") || q.get("proto") || "";
        // A new place is a new history entry (Back returns to the previous view); a new selection is not.
        const moved = Boolean(place(current)) && place(current) !== place(params);
        if (moved && typeof history.pushState === "function") history.pushState(null, "", nextHash);
        else history.replaceState(null, "", nextHash);
      }
    } catch {
      // History API unavailable.
    }
  }

  // State holds only strings and one string array, so a shallow copy is a safe snapshot.
  const getState = () => ({...state, shortlist: [...state.shortlist]});

  function setState(patch) {
    if (!isPlainObject(patch)) return getState();
    const prev = state;
    const next = {...state, ...patch};
    // A view belongs to one prototype; switching prototype alone leaves the old view behind.
    if ("activePrototype" in patch && !("view" in patch) && patch.activePrototype !== state.activePrototype) next.view = "";
    if (Array.isArray(patch.shortlist)) next.shortlist = [...new Set(patch.shortlist.filter((x) => typeof x === "string"))];
    state = next;
    persistState();
    const snap = getState();
    for (const fn of Array.from(listeners)) {
      try {
        fn(snap, prev);
      } catch {
        // Never allow one broken subscriber to block state updates.
      }
    }
    return snap;
  }

  function subscribe(fn) {
    if (typeof fn !== "function") throw new Error("State subscriber must be a function.");
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function toggleShortlist(modelId) {
    if (!modelId) return getState();
    const list = new Set(state.shortlist);
    if (!list.delete(modelId)) list.add(modelId);
    return setState({shortlist: [...list]});
  }

  function renderFaultBoundary(host, featureId, error, retryFn) {
    const featDef = getFeature(featureId);
    host.replaceChildren(el("div", {
      className: "cme-fault-card",
      role: "alert",
      dataset: {qcFaultBoundary: "true", featureId},
    },
    el("div", {className: "cme-fault-head"},
      badge("Section unavailable", "warning"),
      el("strong", null, featDef ? featDef.title : featureId)
    ),
    el("p", {className: "cme-fault-msg"},
      "This section could not be displayed. The rest of the page still works. Details: ",
      error?.message || String(error)),
    el("div", {className: "cme-fault-actions"},
      el("button", {type: "button", className: "cme-btn cme-btn-secondary", onClick: retryFn}, "Retry")
    )));
  }

  function mountFeature(featureId, container, baseCtx = {}) {
    if (!container || typeof container.appendChild !== "function") throw new Error("mountFeature requires a DOM container.");
    const featDef = getFeature(featureId);
    const instanceId = `cme-inst-${++mountSeq}`;
    const innerHost = el("div", {className: `cme-feature-host cme-feat-${featureId}`, dataset: {featureId, instanceId}});
    container.replaceChildren(innerHost);

    let status = "ok";
    let lastError = null;
    let rawHandle = null;
    const makeCtx = (overrideCtx = {}) => ({
      ...baseCtx,
      ...overrideCtx,
      featureId,
      instanceId,
      uid: (name) => `${instanceId}-${name}`,
      state: api.state,
      ui: api.ui,
      data: overrideCtx.data || baseCtx.data,
    });
    const fail = (err) => {
      status = "error";
      lastError = err;
      rawHandle = null;
      renderFaultBoundary(innerHost, featureId, err, runMount);
    };
    function runMount() {
      status = "ok";
      lastError = null;
      innerHost.replaceChildren();
      try {
        if (!featDef) throw new Error(`Feature '${featureId}' is not registered.`);
        const result = featDef.mount(innerHost, makeCtx());
        rawHandle = isPlainObject(result) ? result : {};
      } catch (err) {
        fail(err);
      }
    }
    runMount();

    return {
      get status() { return status; },
      get error() { return lastError; },
      featureId,
      instanceId,
      update(nextCtx) {
        if (status === "error") return;
        try {
          if (typeof rawHandle?.update === "function") rawHandle.update(makeCtx(nextCtx));
          else runMount();
        } catch (err) {
          fail(err);
        }
      },
      unmount() {
        try {
          rawHandle?.unmount?.();
        } catch {
          // Always complete teardown cleanly.
        }
        rawHandle = null;
        container.replaceChildren();
      },
    };
  }

  hydrateState();

  const api = {
    registerPrototype,
    registerFeature,
    getPrototype,
    listPrototypes,
    getFeature,
    listFeatures,
    mountFeature,
    state: {get: getState, set: setState, subscribe, toggleShortlist},
    ui: {el, svgEl, icon, badge, link, formatNum, escapeCsvCell, downloadText, copyText},
  };

  window.CME = api;
})();
