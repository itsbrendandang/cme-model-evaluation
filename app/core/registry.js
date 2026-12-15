(() => {
  "use strict";

  const STORAGE_KEY = "cme.workbench.state.v3";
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
    selectedDisease: "",
    selectedModelId: "ACH-000424",
    shortlist: ["ACH-000424"],
  };

  function hydrateState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (isPlainObject(saved)) {
        if (typeof saved.activePrototype === "string" && saved.activePrototype) state.activePrototype = saved.activePrototype;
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
      if (params.get("proto")) state.activePrototype = params.get("proto");
      if (params.get("disease") !== null) state.selectedDisease = params.get("disease");
      if (params.get("model")) state.selectedModelId = params.get("model");
    } else if (/^p[1-5]_/.test(rawHash)) {
      state.activePrototype = rawHash;
    }
  }

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage unavailable.
    }
    try {
      const params = new URLSearchParams({proto: state.activePrototype});
      if (state.selectedDisease) params.set("disease", state.selectedDisease);
      const nextHash = "#" + params.toString();
      if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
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
    ui: {el, svgEl, badge, link, formatNum, escapeCsvCell, downloadText, copyText},
  };

  window.CME = api;
})();
