(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.data) throw new Error("core/registry.js and core/data_store.js must load before core/workbench.js.");

  const {el, badge} = CME.ui;
  const NAV_ORDER = [
    "p5_local_copilot_hub",
    "p4_discovery_studio",
    "p3_trajectory_forecaster",
    "p1_audit_workbench",
    "p2_rare_cancer_navigator",
  ];
  const SELECTION_KEYS = ["selectedDisease", "selectedModelId", "shortlist"];

  let loadedData = null;
  let activeHandles = [];
  let mountedPrototype = "";
  let domRefs = null;
  let booted = false;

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
        badge("Scope", "verified"),
        el("span", null, proto.evidenceDisclaimer)
      )
    );
  }

  function renderHeader(st) {
    const {tabsHost, diseaseSelect, modelLine, shortlistLine} = domRefs;
    tabsHost.replaceChildren(...orderedPrototypes().map((p) => el("button", {
      type: "button",
      className: "cme-proto-tab",
      "aria-current": p.id === st.activePrototype ? "page" : null,
      onClick: () => CME.state.set({activePrototype: p.id}),
    }, p.shortLabel)));
    if (loadedData && diseaseSelect.options.length <= 1) {
      diseaseSelect.append(...loadedData.allDiseases.map((d) => el("option", {value: d}, d)));
    }
    diseaseSelect.value = st.selectedDisease || "";
    const activeModel = loadedData?.audit?.models?.find((m) => m.id === st.selectedModelId);
    modelLine.textContent = activeModel
      ? `Selected model: ${activeModel.name} (${activeModel.id})`
      : `Selected model: ${st.selectedModelId}`;
    shortlistLine.textContent = `Shortlisted models: ${st.shortlist.length}`;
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
    mountedPrototype = st.activePrototype;
    unmountAll();
    domRefs.stage.replaceChildren(renderPrototype(CME.getPrototype(st.activePrototype), loadedData));
  }

  function buildShell(root) {
    const tabsHost = el("nav", {className: "cme-proto-tabs", "aria-label": "Research workspaces"});
    const diseaseSelect = el("select", {
      "aria-label": "Cancer focus",
      onChange: (ev) => CME.state.set({selectedDisease: ev.target.value}),
    }, el("option", {value: ""}, "All cancer types"));
    const modelLine = el("div", {className: "cme-context-line"});
    const shortlistLine = el("div", {className: "cme-context-line"});
    const sidebar = el("aside", {className: "cme-sidebar"},
      el("div", {className: "cme-brand-wrap"},
        el("span", {className: "cme-logo", "aria-hidden": "true"}, el("i"), el("i"), el("i"), el("i")),
        el("div", null,
          el("div", {className: "cme-brand-title"}, "Cancer Model Evaluation"),
          el("div", {className: "cme-brand-sub"}, "Research Workspace")
        )
      ),
      el("div", {className: "cme-nav-group"}, el("div", {className: "cme-nav-label"}, "Workspace"), tabsHost),
      el("div", {className: "cme-sidebar-context"},
        el("label", {className: "cme-context-field"}, "Cancer focus", diseaseSelect),
        el("div", {className: "cme-context-meta"}, modelLine, shortlistLine)
      )
    );
    const stageStatus = el("p", {className: "cme-stage-status", role: "status"}, "Loading research datasets…");
    const stage = el("div", {id: "cme-workbench-stage"});
    root.replaceChildren(el("div", {className: "cme-app-layout"},
      sidebar,
      el("main", {className: "cme-workbench-main", id: "main-content"}, stageStatus, stage)
    ));
    domRefs = {tabsHost, diseaseSelect, modelLine, shortlistLine, stageStatus, stage};
  }

  async function boot(rootEl) {
    const root = rootEl || (typeof document !== "undefined" ? document.getElementById("cme-workbench-root") : null);
    if (!root) return null;
    if (!booted) {
      buildShell(root);
      CME.state.subscribe((_st, prev) => renderStage(false, prev));
      booted = true;
    }
    try {
      loadedData = await CME.data.loadAll();
      domRefs.stageStatus.textContent = "";
      renderStage(true);
    } catch (err) {
      domRefs.stageStatus.textContent = `Could not initialize workbench: ${err?.message || err}`;
    }
    return {data: loadedData};
  }

  CME.workbench = {boot, renderStage, getMountedHandles: () => [...activeHandles]};

  if (typeof document !== "undefined" && document.getElementById("cme-workbench-root")) boot();
})();
