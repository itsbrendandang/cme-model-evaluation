(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.data) throw new Error("core/registry.js and core/data_store.js must load before core/workbench.js.");

  const {el, badge} = CME.ui;
  const NAV_ORDER = [
    "p5_local_copilot_hub",
    "p4_discovery_studio",
    "p6_connection_map",
    "p3_trajectory_forecaster",
    "p1_audit_workbench",
    "p2_rare_cancer_navigator",
  ];
  const SELECTION_KEYS = ["selectedDisease", "selectedModelId", "shortlist"];
  const APP_NAME = "Cancer Model Evaluation";

  let loadedData = null;
  let activeHandles = [];
  let mountedPrototype = "";
  let domRefs = null;
  let booted = false;
  let tabsSignature = null;

  function orderedPrototypes() {
    const rank = (id) => (NAV_ORDER.includes(id) ? NAV_ORDER.indexOf(id) : NAV_ORDER.length);
    return CME.listPrototypes().sort((a, b) => rank(a.id) - rank(b.id));
  }

  function unmountAll() {
    for (const h of activeHandles) {
      try {
        h.unmount();
      } catch {
        // Ignore teardown errors so all handles clean up.
      }
    }
    activeHandles = [];
  }

  function renderPrototype(proto, data) {
    const slots = el("div", {className: "cme-slots-container", dataset: {layout: proto.layout}});
    for (const slotDef of proto.slots) {
      const region = el("div", {className: `cme-slot-region cme-slot-${slotDef.id}`, dataset: {slotId: slotDef.id}});
      for (const entry of proto.defaultFeatures.filter((item) => item.slot === slotDef.id)) {
        const body = el("div", {className: "cme-module-body"});
        activeHandles.push(CME.mountFeature(entry.featureId, body, {prototypeId: proto.id, data}));
        region.appendChild(el("article", {className: "cme-module-card", dataset: {featureId: entry.featureId}}, body));
      }
      slots.appendChild(region);
    }
    return el("section", {className: `cme-proto-shell proto-${proto.id}`, dataset: {prototypeId: proto.id}},
      el("header", {className: "cme-proto-hero"},
        el("h1", {className: "cme-proto-title"}, proto.name),
        el("p", {className: "cme-proto-tagline"}, proto.tagline)
      ),
      slots,
      el("footer", {className: "cme-evidence-notice", dataset: {evidenceNotice: "true"}},
        badge("Scope and limits", "info"),
        el("span", null, proto.evidenceDisclaimer)
      )
    );
  }

  // One plain line under each view name, so a first-time visitor knows where to go.
  const TAB_HINTS = {
    p5_local_copilot_hub: "Ask a question and see the big picture",
    p4_discovery_studio: "How cancers spread and respond to drugs in the lab",
    p6_connection_map: "Which cancers and drugs are linked",
    p3_trajectory_forecaster: "How the cancer cells are grown",
    p1_audit_workbench: "What is known about each cell line",
    p2_rare_cancer_navigator: "For patients and families",
  };

  function renderTabs(st) {
    const {tabsHost} = domRefs;
    const protos = orderedPrototypes();
    // Build the buttons once and only flip aria-current afterwards, so a tab
    // activated from the keyboard keeps focus instead of being replaced.
    const signature = protos.map((p) => p.id).join("|");
    if (signature !== tabsSignature) {
      tabsHost.replaceChildren(...protos.map((p) => el("button", {
        type: "button",
        className: "cme-proto-tab",
        dataset: {prototypeId: p.id},
        onClick: () => CME.state.set({activePrototype: p.id}),
      }, el("span", {className: "cme-proto-tab-label"}, p.shortLabel),
        TAB_HINTS[p.id] ? el("span", {className: "cme-proto-tab-hint"}, TAB_HINTS[p.id]) : null)));
      tabsSignature = signature;
    }
    for (const tab of tabsHost.children) {
      if (tab.dataset.prototypeId === st.activePrototype) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
  }

  function renderHeader(st) {
    const {diseaseSelect, modelValue, shortlistValue} = domRefs;
    renderTabs(st);
    if (loadedData && diseaseSelect.options.length <= 1) {
      diseaseSelect.append(...loadedData.allDiseases.map((d) => el("option", {value: d}, d)));
    }
    // Views can set a source-specific spelling ("Ewing's Sarcoma"); show the listed equivalent.
    const listed = loadedData?.allDiseases || [];
    const wanted = st.selectedDisease || "";
    const key = (name) => CME.data.normalizeDisease(name).replace(/\bewings\b/g, "ewing").replace(/ cancer$/, "");
    const shown = listed.includes(wanted) ? wanted : (listed.find((d) => key(d) === key(wanted)) || wanted);
    diseaseSelect.value = shown;
    if (loadedData && diseaseSelect.value !== shown) {
      diseaseSelect.append(el("option", {value: shown}, shown));
      diseaseSelect.value = shown;
    }
    const activeModel = loadedData?.audit?.models?.find((m) => m.id === st.selectedModelId);
    const modelText = activeModel ? `${activeModel.name} · ${activeModel.id}` : st.selectedModelId || "None";
    modelValue.textContent = modelText;
    modelValue.setAttribute("title", modelText);
    const count = st.shortlist.length;
    shortlistValue.textContent = `${count} ${count === 1 ? "model" : "models"}`;
    const activeProto = CME.getPrototype(st.activePrototype);
    if (activeProto && typeof document !== "undefined") document.title = `${activeProto.shortLabel} · ${APP_NAME}`;
  }

  function renderStage(forceRebuild = false, prev = null) {
    if (!domRefs || !loadedData) return;
    const st = CME.state.get();
    if (!CME.getPrototype(st.activePrototype)) {
      const first = orderedPrototypes()[0];
      if (first) CME.state.set({activePrototype: first.id});
      return;
    }
    renderHeader(st);

    if (!forceRebuild && mountedPrototype === st.activePrototype && activeHandles.length) {
      // Only modules that read the shared selection need to refresh, and only when it changed.
      const changed = SELECTION_KEYS.filter((key) => !prev || JSON.stringify(prev[key]) !== JSON.stringify(st[key]));
      if (changed.length) {
        for (const handle of activeHandles) handle.update({data: loadedData, changed});
      }
      return;
    }
    const switchedView = Boolean(mountedPrototype) && mountedPrototype !== st.activePrototype;
    mountedPrototype = st.activePrototype;
    unmountAll();
    domRefs.stage.replaceChildren(renderPrototype(CME.getPrototype(st.activePrototype), loadedData));
    // A new view starts at its heading, not at the previous view's scroll offset.
    if (switchedView && typeof window !== "undefined" && typeof window.scrollTo === "function") window.scrollTo(0, 0);
  }

  // The registry reads the URL hash only at startup; keep following it when it is edited or a link is followed later.
  function applyHash() {
    const raw = location.hash.slice(1);
    const cur = CME.state.get();
    const patch = {};
    if (raw.includes("=")) {
      const params = new URLSearchParams(raw);
      if (CME.getPrototype(params.get("proto"))) patch.activePrototype = params.get("proto");
      patch.selectedDisease = params.get("disease") || "";
      if (params.get("model")) patch.selectedModelId = params.get("model");
    } else if (CME.getPrototype(raw)) {
      patch.activePrototype = raw;
    }
    for (const key of Object.keys(patch)) if (patch[key] === cur[key]) delete patch[key];
    if (Object.keys(patch).length) CME.state.set(patch);
  }

  function buildShell(root) {
    const tabsHost = el("nav", {className: "cme-proto-tabs", "aria-label": "Views"});
    const diseaseSelect = el("select", {
      "aria-label": "Cancer type",
      onChange: (ev) => CME.state.set({selectedDisease: ev.target.value}),
    }, el("option", {value: ""}, "All cancer types"));
    const modelValue = el("dd", {className: "cme-context-value"});
    const shortlistValue = el("dd", {className: "cme-context-value"});
    const stageStatus = el("div", {className: "cme-stage-status", role: "status"}, "Loading research data…");
    const stage = el("div", {id: "cme-workbench-stage"});
    const main = el("main", {className: "cme-workbench-main", id: "main-content", tabindex: "-1"}, stageStatus, stage);
    const skipLink = el("a", {
      className: "cme-skip-link",
      href: "#main-content",
      // Focus the content directly; following the href would overwrite the view hash.
      onClick: (ev) => {
        ev.preventDefault();
        main.focus();
      },
    }, "Skip to main content");
    const sidebar = el("aside", {className: "cme-sidebar"},
      el("div", {className: "cme-brand-wrap"},
        el("span", {className: "cme-logo", "aria-hidden": "true"}, el("i"), el("i"), el("i"), el("i")),
        el("div", null,
          el("div", {className: "cme-brand-title"}, "Cancer Model Evaluation"),
          el("div", {className: "cme-brand-sub"}, "Research Workspace")
        )
      ),
      el("div", {className: "cme-nav-group"}, el("div", {className: "cme-nav-label", "aria-hidden": "true"}, "Views"), tabsHost),
      el("div", {className: "cme-sidebar-context"},
        el("label", {className: "cme-context-field"}, "Cancer type", diseaseSelect),
        el("dl", {className: "cme-context-meta"},
          el("div", {className: "cme-context-line"}, el("dt", null, "Selected cell line"), modelValue),
          el("div", {className: "cme-context-line"}, el("dt", null, "Shortlist"), shortlistValue)
        )
      )
    );
    root.replaceChildren(skipLink, el("div", {className: "cme-app-layout"}, sidebar, main));
    domRefs = {tabsHost, diseaseSelect, modelValue, shortlistValue, stageStatus, stage};
    renderHeader(CME.state.get());
  }

  function showLoadError(err, retry) {
    domRefs.stageStatus.replaceChildren(el("div", {className: "cme-fault-card cme-load-error"},
      el("strong", null, "The research data could not be loaded."),
      el("p", {className: "cme-fault-msg"}, `Details: ${err?.message || err}`),
      el("div", {className: "cme-fault-actions"},
        el("button", {type: "button", className: "cme-btn cme-btn-secondary", onClick: retry}, "Retry")
      )
    ));
  }

  async function boot(rootEl) {
    const root = rootEl || (typeof document !== "undefined" ? document.getElementById("cme-workbench-root") : null);
    if (!root) return null;
    if (!booted) {
      buildShell(root);
      CME.state.subscribe((st, prev) => {
        // Before the data arrives only the sidebar can follow the state.
        if (loadedData) renderStage(false, prev);
        else renderHeader(st);
      });
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("hashchange", applyHash);
      }
      booted = true;
    }
    try {
      domRefs.stageStatus.textContent = "Loading research data…";
      loadedData = await CME.data.loadAll();
      domRefs.stageStatus.textContent = "";
      renderStage(true);
    } catch (err) {
      showLoadError(err, () => boot(root));
    }
    return {data: loadedData};
  }

  CME.workbench = {boot, renderStage, getMountedHandles: () => [...activeHandles]};

  if (typeof document !== "undefined" && document.getElementById("cme-workbench-root")) boot();
})();
