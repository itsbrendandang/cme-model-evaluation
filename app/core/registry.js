(() => {
  "use strict";

  const STORAGE_KEY = "cme.workbench.state.v2";
  const prototypes = new Map();
  const features = new Map();
  const qcChecks = new Map();
  const simulatedFaults = new Set();
  const listeners = new Set();
  let mountSeq = 0;

  function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (isPlainObject(attrs)) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === undefined || val === null || val === false) continue;
        if (key === "className" || key === "class") {
          node.className = String(val);
        } else if (key === "htmlFor" || key === "for") {
          node.htmlFor = String(val);
        } else if (key === "dataset" && isPlainObject(val)) {
          for (const [dk, dv] of Object.entries(val)) {
            if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
          }
        } else if (key === "style") {
          if (typeof val === "string") node.setAttribute("style", val);
          else if (isPlainObject(val)) Object.assign(node.style, val);
        } else if (key.startsWith("on") && typeof val === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === "value") {
          node.value = String(val);
        } else if (key === "textContent") {
          node.textContent = String(val);
        } else if (["disabled", "hidden", "checked", "selected", "readOnly", "required", "multiple", "open"].includes(key)) {
          node[key] = Boolean(val);
          if (val === true) node.setAttribute(key, "");
        } else {
          node.setAttribute(key, val === true ? "" : String(val));
        }
      }
    }
    const appendChild = (child) => {
      if (child === undefined || child === null || typeof child === "boolean") return;
      if (Array.isArray(child)) {
        for (const nested of child) appendChild(nested);
      } else if (typeof child === "object" && child.nodeType) {
        node.appendChild(child);
      } else {
        node.appendChild(document.createTextNode(String(child)));
      }
    };
    for (const child of children) appendChild(child);
    return node;
  }

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (isPlainObject(attrs)) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === undefined || val === null || val === false) continue;
        if (key === "className") node.setAttribute("class", String(val));
        else if (key.startsWith("on") && typeof val === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === "textContent") {
          node.textContent = String(val);
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    const appendChild = (child) => {
      if (child === undefined || child === null || typeof child === "boolean") return;
      if (Array.isArray(child)) {
        for (const nested of child) appendChild(nested);
      } else if (typeof child === "object" && child.nodeType) {
        node.appendChild(child);
      } else {
        node.appendChild(document.createTextNode(String(child)));
      }
    };
    for (const child of children) appendChild(child);
    return node;
  }

  function badge(text, tone = "info") {
    return el("span", {className: "cme-badge", dataset: {tone}}, text);
  }

  function link(text, href) {
    return el("a", {
      className: "cme-external-link",
      href,
      target: "_blank",
      rel: "noopener noreferrer",
    }, text);
  }

  function formatNum(value, decimals = 2) {
    const num = Number(value);
    if (value === null || value === undefined || value === "" || !Number.isFinite(num)) {
      return "—";
    }
    const fixed = num.toFixed(decimals);
    return fixed.startsWith("-") ? "−" + fixed.slice(1) : fixed;
  }

  function escapeCsvCell(value) {
    const raw = String(value ?? "");
    const safe = /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  }

  function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
    if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
      return false;
    }
    const blob = new Blob([text], {type: mime});
    const url = URL.createObjectURL(blob);
    const anchor = el("a", {href: url, download: filename, hidden: true});
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }

  async function copyText(text) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Clipboard API can be unavailable in restricted contexts.
    }
    return false;
  }

  function registerPrototype(def) {
    if (!isPlainObject(def)) throw new Error("Prototype definition must be an object.");
    for (const key of ["id", "shortLabel", "name", "tagline", "audience", "layout", "evidenceDisclaimer"]) {
      if (typeof def[key] !== "string" || !def[key].trim()) {
        throw new Error(`Prototype missing required string field '${key}'.`);
      }
    }
    if (!Array.isArray(def.slots) || !def.slots.length) {
      throw new Error(`Prototype '${def.id}' must define at least one slot.`);
    }
    if (!Array.isArray(def.defaultFeatures)) {
      throw new Error(`Prototype '${def.id}' must define defaultFeatures array.`);
    }
    const copy = cloneJson(def);
    prototypes.set(copy.id, copy);
    return copy;
  }

  function registerFeature(def) {
    if (!isPlainObject(def)) throw new Error("Feature definition must be an object.");
    for (const key of ["id", "prototype", "title", "slot", "category", "defaultVariant"]) {
      if (typeof def[key] !== "string" || !def[key].trim()) {
        throw new Error(`Feature missing required string field '${key}'.`);
      }
    }
    if (!Array.isArray(def.variants) || !def.variants.length) {
      throw new Error(`Feature '${def.id}' must define at least one variant.`);
    }
    if (!def.variants.some((v) => v && v.id === def.defaultVariant)) {
      throw new Error(`Feature '${def.id}' defaultVariant '${def.defaultVariant}' is not in variants.`);
    }
    if (typeof def.mount !== "function") {
      throw new Error(`Feature '${def.id}' must provide a mount(container, ctx) function.`);
    }
    if (typeof def.validate !== "function") {
      throw new Error(`Feature '${def.id}' must provide a validate(ctx) function.`);
    }
    features.set(def.id, {
      ...def,
      variants: def.variants.map((v) => ({...v})),
    });
    return features.get(def.id);
  }

  function registerQCCheck(checkDef) {
    if (!isPlainObject(checkDef)) throw new Error("QC check definition must be an object.");
    for (const key of ["id", "scope", "category", "title"]) {
      if (typeof checkDef[key] !== "string" || !checkDef[key].trim()) {
        throw new Error(`QC check missing required string field '${key}'.`);
      }
    }
    if (typeof checkDef.run !== "function") {
      throw new Error(`QC check '${checkDef.id}' must define a run(ctx) function.`);
    }
    qcChecks.set(checkDef.id, {...checkDef});
    return qcChecks.get(checkDef.id);
  }

  function getPrototype(id) {
    return prototypes.get(id) || null;
  }

  function listPrototypes() {
    return Array.from(prototypes.values());
  }

  function getFeature(id) {
    return features.get(id) || null;
  }

  function listFeatures(filter) {
    const all = Array.from(features.values());
    if (!isPlainObject(filter)) return all;
    return all.filter((item) =>
      (!filter.prototype || item.prototype === filter.prototype) &&
      (!filter.slot || item.slot === filter.slot) &&
      (!filter.category || item.category === filter.category)
    );
  }

  function listQCChecks(scope) {
    const all = Array.from(qcChecks.values());
    if (!scope) return all;
    return all.filter((c) => c.scope === scope);
  }

  const defaultState = {
    activePrototype: "p5_local_copilot_hub",
    comparePrototype: "",
    qcDrawerOpen: false,
    swapEditMode: false,
    selectedDisease: "",
    selectedModelId: "ACH-000424",
    selectedCohort: "peddep",
    shortlist: ["ACH-000424"],
    overrides: {},
  };

  let state = cloneJson(defaultState);

  function sanitizeOverride(raw) {
    if (!isPlainObject(raw)) return {disabled: [], variants: {}, swaps: {}, added: []};
    return {
      disabled: Array.isArray(raw.disabled) ? raw.disabled.filter((x) => typeof x === "string") : [],
      variants: isPlainObject(raw.variants) ? {...raw.variants} : {},
      swaps: isPlainObject(raw.swaps) ? {...raw.swaps} : {},
      added: Array.isArray(raw.added)
        ? raw.added.filter((x) => isPlainObject(x) && typeof x.featureId === "string" && typeof x.slot === "string")
            .map((x) => ({featureId: x.featureId, slot: x.slot, variant: typeof x.variant === "string" ? x.variant : undefined}))
        : [],
    };
  }

  function hydrateState() {
    let saved = null;
    try {
      if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) saved = JSON.parse(raw);
      }
    } catch {
      // Ignore storage errors in sandboxed/private modes.
    }
    if (isPlainObject(saved)) {
      if (typeof saved.activePrototype === "string" && saved.activePrototype) {
        state.activePrototype = saved.activePrototype;
      }
      if (typeof saved.comparePrototype === "string") state.comparePrototype = saved.comparePrototype;
      if (typeof saved.selectedDisease === "string") state.selectedDisease = saved.selectedDisease;
      if (typeof saved.selectedModelId === "string" && saved.selectedModelId) state.selectedModelId = saved.selectedModelId;
      if (typeof saved.selectedCohort === "string" && saved.selectedCohort) state.selectedCohort = saved.selectedCohort;
      if (Array.isArray(saved.shortlist)) {
        state.shortlist = Array.from(new Set(saved.shortlist.filter((x) => typeof x === "string")));
      }
      if (isPlainObject(saved.overrides)) {
        const clean = {};
        for (const [pid, ov] of Object.entries(saved.overrides)) clean[pid] = sanitizeOverride(ov);
        state.overrides = clean;
      }
    }
    if (typeof location !== "undefined" && location.hash && location.hash.length > 1) {
      const rawHash = location.hash.slice(1);
      if (rawHash.includes("=")) {
        const params = new URLSearchParams(rawHash);
        const proto = params.get("proto");
        const cmp = params.get("compare");
        const dis = params.get("disease");
        const mod = params.get("model");
        if (proto) state.activePrototype = proto;
        if (cmp !== null) state.comparePrototype = cmp;
        if (dis !== null) state.selectedDisease = dis;
        if (mod) state.selectedModelId = mod;
      } else if (/^p[1-5]_/.test(rawHash)) {
        state.activePrototype = rawHash;
      }
    }
  }

  function persistState() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          activePrototype: state.activePrototype,
          comparePrototype: state.comparePrototype,
          selectedDisease: state.selectedDisease,
          selectedModelId: state.selectedModelId,
          selectedCohort: state.selectedCohort,
          shortlist: state.shortlist,
          overrides: state.overrides,
        }));
      }
    } catch {
      // Storage unavailable.
    }
    try {
      if (typeof history !== "undefined" && history.replaceState && typeof location !== "undefined") {
        const params = new URLSearchParams();
        params.set("proto", state.activePrototype);
        if (state.comparePrototype) params.set("compare", state.comparePrototype);
        if (state.selectedDisease) params.set("disease", state.selectedDisease);
        const nextHash = "#" + params.toString();
        if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
      }
    } catch {
      // History API unavailable.
    }
  }

  function notify(prevState) {
    const snap = getState();
    for (const fn of Array.from(listeners)) {
      try {
        fn(snap, prevState);
      } catch {
        // Never allow one broken subscriber to block state updates.
      }
    }
  }

  function getState() {
    return cloneJson(state);
  }

  function setState(patch) {
    if (!isPlainObject(patch)) return getState();
    const prev = getState();
    const next = {...state, ...patch};
    if (isPlainObject(patch.overrides)) {
      const clean = {};
      for (const [pid, ov] of Object.entries(patch.overrides)) clean[pid] = sanitizeOverride(ov);
      next.overrides = clean;
    }
    if (Array.isArray(patch.shortlist)) {
      next.shortlist = Array.from(new Set(patch.shortlist.filter((x) => typeof x === "string")));
    }
    state = next;
    persistState();
    notify(prev);
    return getState();
  }

  function subscribe(fn) {
    if (typeof fn !== "function") throw new Error("State subscriber must be a function.");
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function ensureOverride(overrides, protoId) {
    const next = cloneJson(overrides || {});
    next[protoId] = sanitizeOverride(next[protoId]);
    return next;
  }

  function getEffectiveFeatures(protoId) {
    const proto = getPrototype(protoId);
    if (!proto) return [];
    const ov = sanitizeOverride(state.overrides[protoId]);
    const list = [];

    for (const entry of proto.defaultFeatures) {
      const swappedId = ov.swaps[entry.featureId];
      const effectiveId = (swappedId && features.has(swappedId)) ? swappedId : entry.featureId;
      const featDef = getFeature(effectiveId);
      const explicitVariant = ov.variants[effectiveId];
      const variant = (featDef && explicitVariant && featDef.variants.some((v) => v.id === explicitVariant))
        ? explicitVariant
        : (entry.variant && featDef && featDef.variants.some((v) => v.id === entry.variant))
          ? entry.variant
          : (featDef ? featDef.defaultVariant : (entry.variant || "default"));
      const enabled = !ov.disabled.includes(effectiveId) && !ov.disabled.includes(entry.featureId);
      list.push({
        slot: entry.slot,
        featureId: effectiveId,
        sourceDefaultId: entry.featureId,
        swappedFrom: swappedId && swappedId !== entry.featureId ? entry.featureId : null,
        borrowed: false,
        variant,
        enabled,
      });
    }

    for (const added of ov.added) {
      const featDef = getFeature(added.featureId);
      if (!featDef) continue;
      const explicitVariant = ov.variants[added.featureId] || added.variant;
      const variant = (explicitVariant && featDef.variants.some((v) => v.id === explicitVariant))
        ? explicitVariant
        : featDef.defaultVariant;
      list.push({
        slot: added.slot,
        featureId: added.featureId,
        sourceDefaultId: null,
        swappedFrom: null,
        borrowed: true,
        variant,
        enabled: !ov.disabled.includes(added.featureId),
      });
    }

    return list;
  }

  function setFeatureEnabled(protoId, featureId, enabled) {
    const nextOverrides = ensureOverride(state.overrides, protoId);
    const ov = nextOverrides[protoId];
    const disabledSet = new Set(ov.disabled);
    if (enabled) {
      disabledSet.delete(featureId);
      const proto = getPrototype(protoId);
      if (proto) {
        for (const def of proto.defaultFeatures) {
          if (ov.swaps[def.featureId] === featureId) disabledSet.delete(def.featureId);
        }
      }
    } else {
      disabledSet.add(featureId);
    }
    ov.disabled = Array.from(disabledSet);
    return setState({overrides: nextOverrides});
  }

  function setFeatureVariant(protoId, featureId, variantId) {
    const nextOverrides = ensureOverride(state.overrides, protoId);
    nextOverrides[protoId].variants[featureId] = variantId;
    return setState({overrides: nextOverrides});
  }

  function swapFeature(protoId, targetFeatureId, replacementFeatureId) {
    if (!features.has(replacementFeatureId)) {
      throw new Error(`Unknown replacement feature '${replacementFeatureId}'.`);
    }
    const proto = getPrototype(protoId);
    if (!proto) throw new Error(`Unknown prototype '${protoId}'.`);
    const nextOverrides = ensureOverride(state.overrides, protoId);
    const ov = nextOverrides[protoId];

    let sourceDefaultId = proto.defaultFeatures.find((d) => d.featureId === targetFeatureId)?.featureId || null;
    if (!sourceDefaultId) {
      for (const [defId, activeId] of Object.entries(ov.swaps)) {
        if (activeId === targetFeatureId) {
          sourceDefaultId = defId;
          break;
        }
      }
    }

    if (sourceDefaultId) {
      if (replacementFeatureId === sourceDefaultId) delete ov.swaps[sourceDefaultId];
      else ov.swaps[sourceDefaultId] = replacementFeatureId;
      ov.disabled = ov.disabled.filter((id) => id !== sourceDefaultId && id !== targetFeatureId && id !== replacementFeatureId);
    } else {
      const idx = ov.added.findIndex((a) => a.featureId === targetFeatureId);
      if (idx >= 0) {
        ov.added[idx] = {...ov.added[idx], featureId: replacementFeatureId};
        ov.disabled = ov.disabled.filter((id) => id !== targetFeatureId && id !== replacementFeatureId);
      } else {
        throw new Error(`Target feature '${targetFeatureId}' is not active in prototype '${protoId}'.`);
      }
    }
    return setState({overrides: nextOverrides});
  }

  function addBorrowedFeature(protoId, featureId, slot) {
    if (!features.has(featureId)) throw new Error(`Unknown feature '${featureId}'.`);
    const proto = getPrototype(protoId);
    if (!proto) throw new Error(`Unknown prototype '${protoId}'.`);
    const targetSlot = slot && proto.slots.some((s) => s.id === slot) ? slot : proto.slots[0].id;
    const nextOverrides = ensureOverride(state.overrides, protoId);
    const ov = nextOverrides[protoId];
    const already = getEffectiveFeatures(protoId).some((e) => e.featureId === featureId && e.slot === targetSlot);
    if (!already) {
      ov.added.push({featureId, slot: targetSlot});
    }
    ov.disabled = ov.disabled.filter((id) => id !== featureId);
    return setState({overrides: nextOverrides});
  }

  function removeAddedFeature(protoId, featureId) {
    const nextOverrides = ensureOverride(state.overrides, protoId);
    const ov = nextOverrides[protoId];
    ov.added = ov.added.filter((a) => a.featureId !== featureId);
    return setState({overrides: nextOverrides});
  }

  function resetPrototypeOverrides(protoId) {
    const nextOverrides = cloneJson(state.overrides || {});
    if (protoId) delete nextOverrides[protoId];
    else {
      for (const k of Object.keys(nextOverrides)) delete nextOverrides[k];
    }
    return setState({overrides: nextOverrides});
  }

  function toggleShortlist(modelId) {
    if (!modelId) return getState();
    const list = new Set(state.shortlist);
    if (list.has(modelId)) list.delete(modelId);
    else list.add(modelId);
    return setState({shortlist: Array.from(list)});
  }

  function exportConfig() {
    return {
      schema: "cme.workbench.config.v1",
      exportedAt: new Date().toISOString(),
      activePrototype: state.activePrototype,
      comparePrototype: state.comparePrototype,
      selectedDisease: state.selectedDisease,
      selectedModelId: state.selectedModelId,
      shortlist: [...state.shortlist],
      overrides: cloneJson(state.overrides),
    };
  }

  function importConfig(obj) {
    if (!isPlainObject(obj) || obj.schema !== "cme.workbench.config.v1") {
      throw new Error("Invalid workbench config: expected schema 'cme.workbench.config.v1'.");
    }
    const patch = {};
    if (typeof obj.activePrototype === "string" && prototypes.has(obj.activePrototype)) {
      patch.activePrototype = obj.activePrototype;
    }
    if (typeof obj.comparePrototype === "string") {
      patch.comparePrototype = obj.comparePrototype && prototypes.has(obj.comparePrototype) ? obj.comparePrototype : "";
    }
    if (typeof obj.selectedDisease === "string") patch.selectedDisease = obj.selectedDisease;
    if (typeof obj.selectedModelId === "string" && obj.selectedModelId) patch.selectedModelId = obj.selectedModelId;
    if (Array.isArray(obj.shortlist)) patch.shortlist = obj.shortlist;
    if (isPlainObject(obj.overrides)) patch.overrides = obj.overrides;
    return setState(patch);
  }

  function simulateFault(featureId) {
    simulatedFaults.add(featureId);
  }

  function clearSimulatedFault(featureId) {
    if (featureId) simulatedFaults.delete(featureId);
    else simulatedFaults.clear();
  }

  function hasSimulatedFault(featureId) {
    return simulatedFaults.has(featureId);
  }

  function renderFaultBoundary(host, featureId, protoId, variant, error, retryFn) {
    host.replaceChildren();
    const msg = error && error.message ? error.message : String(error);
    const stackLines = error && error.stack
      ? String(error.stack).split("\n").slice(0, 3).join("\n")
      : "";
    const featDef = getFeature(featureId);
    const card = el("div", {
      className: "cme-fault-card",
      role: "alert",
      dataset: {
        qcFaultBoundary: "true",
        featureId,
        prototypeId: protoId || "",
      },
    },
    el("div", {className: "cme-fault-head"},
      badge("Module isolated", "warning"),
      el("strong", null, featDef ? featDef.title : featureId),
      el("code", null, featureId)
    ),
    el("p", {className: "cme-fault-msg"}, "This module encountered an error and was isolated so sibling features continue operating safely: ", msg),
    stackLines ? el("pre", {className: "cme-fault-stack"}, stackLines) : null,
    el("div", {className: "cme-fault-actions"},
      el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: () => {
          clearSimulatedFault(featureId);
          retryFn();
        },
      }, "Retry Mount"),
      featDef && variant !== featDef.defaultVariant && protoId ? el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: () => {
          clearSimulatedFault(featureId);
          setFeatureVariant(protoId, featureId, featDef.defaultVariant);
        },
      }, "Switch to Safe Default Variant") : null,
      protoId ? el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: () => {
          clearSimulatedFault(featureId);
          setFeatureEnabled(protoId, featureId, false);
        },
      }, "Disable Module") : null
    ));
    host.appendChild(card);
  }

  function mountFeature(featureId, container, baseCtx = {}) {
    if (!container || typeof container.appendChild !== "function") {
      throw new Error("mountFeature requires a valid DOM container.");
    }
    const featDef = getFeature(featureId);
    const instanceId = `cme-inst-${++mountSeq}`;
    const uid = (name) => `${instanceId}-${name}`;
    const protoId = baseCtx.prototypeId || "";
    const variant = baseCtx.variant || (featDef ? featDef.defaultVariant : "default");

    container.replaceChildren();
    const innerHost = el("div", {
      className: `cme-feature-host cme-feat-${featureId}`,
      dataset: {featureId, variant, instanceId},
    });
    container.appendChild(innerHost);

    let status = "ok";
    let lastError = null;
    let rawHandle = null;
    const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();

    const makeCtx = (overrideCtx = {}) => ({
      ...baseCtx,
      ...overrideCtx,
      featureId,
      prototypeId: protoId,
      variant: overrideCtx.variant || variant,
      instanceId,
      uid,
      state: api.state,
      ui: api.ui,
      data: overrideCtx.data || baseCtx.data,
    });

    const runMount = () => {
      status = "ok";
      lastError = null;
      innerHost.replaceChildren();
      try {
        if (!featDef) throw new Error(`Feature '${featureId}' is not registered.`);
        if (simulatedFaults.has(featureId)) {
          throw new Error(`Simulated module fault triggered for '${featureId}'.`);
        }
        const result = featDef.mount(innerHost, makeCtx());
        rawHandle = isPlainObject(result) ? result : {};
      } catch (err) {
        status = "error";
        lastError = err;
        rawHandle = null;
        renderFaultBoundary(innerHost, featureId, protoId, variant, err, runMount);
      }
    };

    runMount();
    const mountMs = (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()) - t0;

    return {
      get status() {
        return status;
      },
      get error() {
        return lastError;
      },
      featureId,
      variant,
      instanceId,
      update(nextCtx) {
        if (status === "error") return;
        try {
          if (simulatedFaults.has(featureId)) {
            throw new Error(`Simulated update fault triggered for '${featureId}'.`);
          }
          if (rawHandle && typeof rawHandle.update === "function") {
            rawHandle.update(makeCtx(nextCtx));
          } else {
            runMount();
          }
        } catch (err) {
          status = "error";
          lastError = err;
          rawHandle = null;
          renderFaultBoundary(innerHost, featureId, protoId, variant, err, runMount);
        }
      },
      unmount() {
        try {
          if (rawHandle && typeof rawHandle.unmount === "function") rawHandle.unmount();
        } catch {
          // Always complete teardown cleanly.
        }
        rawHandle = null;
        container.replaceChildren();
      },
      getDiagnostics() {
        return {
          featureId,
          prototypeId: protoId,
          variant,
          instanceId,
          status,
          mountMs: Number(mountMs.toFixed(2)),
          error: lastError ? (lastError.message || String(lastError)) : null,
          childNodes: innerHost.childNodes.length,
        };
      },
    };
  }

  hydrateState();

  const api = {
    registerPrototype,
    registerFeature,
    registerQCCheck,
    getPrototype,
    listPrototypes,
    getFeature,
    listFeatures,
    listQCChecks,
    mountFeature,
    simulateFault,
    clearSimulatedFault,
    hasSimulatedFault,
    state: {
      get: getState,
      set: setState,
      subscribe,
      getEffectiveFeatures,
      setFeatureEnabled,
      setFeatureVariant,
      swapFeature,
      addBorrowedFeature,
      removeAddedFeature,
      resetPrototypeOverrides,
      toggleShortlist,
      exportConfig,
      importConfig,
    },
    ui: {
      el,
      svgEl,
      badge,
      link,
      formatNum,
      escapeCsvCell,
      downloadText,
      copyText,
    },
  };

  window.CME = api;
})();
