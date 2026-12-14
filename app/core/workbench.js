(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || !CME.data || !CME.qc) {
    throw new Error("core/registry.js, core/data_store.js, and core/qc_engine.js must load before core/workbench.js.");
  }

  const {el, badge} = CME.ui;
  const NAV_ORDER = [
    "p5_local_copilot_hub",
    "p4_discovery_studio",
    "p3_trajectory_forecaster",
    "p1_audit_workbench",
    "p2_rare_cancer_navigator",
  ];

  let loadedData = null;
  let activeHandles = [];
  let lastStructuralSig = "";
  let lastSelectionSig = "";
  let lastQCReport = null;
  let qcDrawerTab = "checks";
  let qcFilter = "all";
  let domRefs = null;
  let booted = false;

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

  function structuralSignature(st) {
    return JSON.stringify({
      activePrototype: st.activePrototype,
      comparePrototype: st.comparePrototype,
      swapEditMode: st.swapEditMode,
      overrides: st.overrides,
    });
  }

  function selectionSignature(st) {
    return JSON.stringify({
      selectedDisease: st.selectedDisease,
      selectedModelId: st.selectedModelId,
      selectedCohort: st.selectedCohort,
      shortlist: st.shortlist,
    });
  }

  function orderedPrototypes() {
    const all = CME.listPrototypes();
    const byId = new Map(all.map((p) => [p.id, p]));
    const ordered = [];
    for (const id of NAV_ORDER) {
      if (byId.has(id)) {
        ordered.push(byId.get(id));
        byId.delete(id);
      }
    }
    for (const p of byId.values()) ordered.push(p);
    return ordered;
  }

  function allFeatureOptionsGrouped() {
    return orderedPrototypes().map((proto) => ({
      proto,
      features: CME.listFeatures({prototype: proto.id}),
    })).filter((g) => g.features.length > 0);
  }

  function buildFeatureSwapSelect(protoId, targetFeatureId, currentFeatureId) {
    const groups = allFeatureOptionsGrouped();
    const select = el("select", {
      "aria-label": `Swap feature for ${targetFeatureId}`,
      onChange: (ev) => {
        const nextId = ev.target.value;
        if (nextId && nextId !== currentFeatureId) {
          CME.state.swapFeature(protoId, targetFeatureId, nextId);
        }
      },
    });
    for (const {proto, features} of groups) {
      const groupEl = el("optgroup", {label: proto.shortLabel});
      for (const f of features) {
        groupEl.appendChild(el("option", {
          value: f.id,
          selected: f.id === currentFeatureId,
        }, `${f.title} (${f.id})`));
      }
      select.appendChild(groupEl);
    }
    return select;
  }

  function buildVariantSelect(protoId, featDef, currentVariant) {
    const select = el("select", {
      "aria-label": `Variant for ${featDef.title}`,
      onChange: (ev) => {
        CME.state.setFeatureVariant(protoId, featDef.id, ev.target.value);
      },
    });
    for (const v of featDef.variants) {
      select.appendChild(el("option", {
        value: v.id,
        selected: v.id === currentVariant,
      }, v.label || v.id));
    }
    return select;
  }

  function renderPrototypeColumn(protoId, st, data) {
    const proto = CME.getPrototype(protoId) || orderedPrototypes()[0];
    if (!proto) {
      return el("section", {className: "cme-proto-shell"}, el("p", null, `Prototype '${protoId}' is not registered.`));
    }

    const effective = CME.state.getEffectiveFeatures(proto.id);
    const hasOverrides = Boolean(st.overrides && st.overrides[proto.id]);

    const shell = el("section", {
      className: `cme-proto-shell proto-${proto.id}`,
      dataset: {prototypeId: proto.id},
    });

    const hero = el("header", {className: "cme-proto-hero"},
      el("h1", {className: "cme-proto-title"}, proto.name),
      el("p", {className: "cme-proto-tagline"}, proto.tagline)
    );
    shell.appendChild(hero);

    const slotsContainer = el("div", {
      className: "cme-slots-container",
      dataset: {layout: proto.layout},
    });

    for (const slotDef of proto.slots) {
      const slotEntries = effective.filter((item) => item.slot === slotDef.id);
      const slotRegion = el("div", {
        className: `cme-slot-region cme-slot-${slotDef.id}`,
        dataset: {slotId: slotDef.id},
      });

      if (st.swapEditMode) {
        slotRegion.appendChild(el("div", {className: "cme-slot-banner"},
          el("span", null, `Slot: ${slotDef.label || slotDef.id}`),
          el("span", null, `${slotEntries.filter((e) => e.enabled).length} active`)
        ));
      }

      for (const entry of slotEntries) {
        const featDef = CME.getFeature(entry.featureId);
        if (!entry.enabled) {
          if (!st.swapEditMode) continue;
          slotRegion.appendChild(el("div", {className: "cme-module-card is-disabled"},
            el("span", null, `${featDef ? featDef.title : entry.featureId} (hidden)`),
            el("button", {
              type: "button",
              className: "cme-btn cme-btn-secondary",
              onClick: () => CME.state.setFeatureEnabled(proto.id, entry.featureId, true),
            }, "Enable module")
          ));
          continue;
        }

        const isCrossProto = Boolean(featDef && featDef.prototype !== proto.id);
        const sourceProto = featDef ? CME.getPrototype(featDef.prototype) : null;
        const cardClasses = ["cme-module-card"];
        if (st.swapEditMode) cardClasses.push("is-edit-mode");
        if (entry.swappedFrom || entry.borrowed) cardClasses.push("is-swapped");

        const card = el("article", {
          className: cardClasses.join(" "),
          dataset: {
            featureId: entry.featureId,
            variant: entry.variant,
            swappedFrom: entry.swappedFrom || "",
            borrowed: entry.borrowed ? "true" : "false",
          },
        });

        const bodyHost = el("div", {className: "cme-module-body"});
        const handle = CME.mountFeature(entry.featureId, bodyHost, {
          prototypeId: proto.id,
          variant: entry.variant,
          data,
        });
        activeHandles.push(handle);

        const showChrome = st.swapEditMode || entry.swappedFrom || entry.borrowed;
        if (showChrome && featDef) {
          const faulted = handle.status === "error";
          const chrome = el("div", {className: "cme-module-chrome"},
            el("div", {className: "cme-module-chrome-meta"},
              el("strong", null, featDef.title),
              isCrossProto && sourceProto ? badge(`From ${sourceProto.shortLabel}`, "info") : null,
              entry.swappedFrom ? badge(`Replaced ${entry.swappedFrom}`, "warning") : null,
              entry.borrowed ? badge("Borrowed", "info") : null,
              badge(faulted ? "Fault Isolated" : "QC OK", faulted ? "fail" : "verified")
            ),
            st.swapEditMode ? el("div", {className: "cme-module-chrome-controls"},
              buildVariantSelect(proto.id, featDef, entry.variant),
              buildFeatureSwapSelect(proto.id, entry.sourceDefaultId || entry.featureId, entry.featureId),
              el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                title: "Inject fault into this module only",
                onClick: () => {
                  CME.simulateFault(entry.featureId);
                  renderStage(true);
                },
              }, "Simulate fault"),
              entry.borrowed ? el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => CME.state.removeAddedFeature(proto.id, entry.featureId),
              }, "Remove") : el("button", {
                type: "button",
                className: "cme-btn cme-btn-secondary",
                onClick: () => CME.state.setFeatureEnabled(proto.id, entry.featureId, false),
              }, "Hide")
            ) : null
          );
          card.appendChild(chrome);
        }

        card.appendChild(bodyHost);
        slotRegion.appendChild(card);
      }

      slotsContainer.appendChild(slotRegion);
    }

    shell.appendChild(slotsContainer);

    if (st.swapEditMode) {
      const featureSelect = el("select", {"aria-label": `Select feature to add to ${proto.shortLabel}`});
      for (const {proto: gp, features} of allFeatureOptionsGrouped()) {
        const og = el("optgroup", {label: gp.shortLabel});
        for (const f of features) {
          og.appendChild(el("option", {value: f.id}, `${f.title} (${f.id})`));
        }
        featureSelect.appendChild(og);
      }
      const slotSelect = el("select", {"aria-label": `Select slot in ${proto.shortLabel}`});
      for (const s of proto.slots) {
        slotSelect.appendChild(el("option", {value: s.id}, s.label || s.id));
      }

      shell.appendChild(el("div", {className: "cme-borrow-bar"},
        el("strong", null, "Add or swap modules"),
        el("div", {className: "cme-borrow-controls"},
          featureSelect,
          slotSelect,
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-primary",
            onClick: () => {
              if (featureSelect.value) {
                CME.state.addBorrowedFeature(proto.id, featureSelect.value, slotSelect.value);
              }
            },
          }, "+ Add to view"),
          hasOverrides ? el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => CME.state.resetPrototypeOverrides(proto.id),
          }, "Reset defaults") : null
        )
      ));
    }

    shell.appendChild(el("footer", {className: "cme-evidence-notice", dataset: {evidenceNotice: "true"}},
      badge("Scope", "verified"),
      el("span", null, proto.evidenceDisclaimer)
    ));

    return shell;
  }

  function renderHeader(st, data) {
    if (!domRefs) return;
    const {
      tabsHost,
      diseaseSelect,
      modelLine,
      shortlistLine,
      swapBtn,
      compareBtn,
      compareSelect,
      qcBtn,
      mainEl,
    } = domRefs;

    const protos = orderedPrototypes();
    tabsHost.replaceChildren(...protos.map((p) =>
      el("button", {
        type: "button",
        className: "cme-proto-tab",
        "aria-current": p.id === st.activePrototype ? "page" : null,
        onClick: () => CME.state.set({activePrototype: p.id}),
      }, p.shortLabel)
    ));

    if (data && diseaseSelect.options.length <= 1) {
      for (const d of data.allDiseases) {
        diseaseSelect.appendChild(el("option", {value: d}, d));
      }
    }
    diseaseSelect.value = st.selectedDisease || "";

    const activeModel = data?.audit?.models?.find((m) => m.id === st.selectedModelId);
    modelLine.textContent = activeModel
      ? `Selected model: ${activeModel.name} (${activeModel.id})`
      : `Selected model: ${st.selectedModelId}`;
    shortlistLine.textContent = `Shortlisted models: ${st.shortlist.length}`;

    swapBtn.setAttribute("aria-pressed", String(Boolean(st.swapEditMode)));

    const comparing = Boolean(st.comparePrototype);
    compareBtn.setAttribute("aria-pressed", String(comparing));
    compareSelect.hidden = !comparing;
    if (mainEl) {
      mainEl.classList.toggle("is-comparing", comparing);
    }
    compareSelect.replaceChildren(...protos.map((p) =>
      el("option", {
        value: p.id,
        selected: p.id === st.comparePrototype,
      }, `Compare: ${p.shortLabel}`)
    ));

    qcBtn.setAttribute("aria-pressed", String(Boolean(st.qcDrawerOpen)));
    if (lastQCReport) {
      const {pass, fail, warn, total} = lastQCReport.summary;
      const tone = fail > 0 ? "fail" : warn > 0 ? "warn" : "pass";
      qcBtn.replaceChildren(
        el("span", null, "Quality control"),
        el("span", {className: "cme-qc-pill", dataset: {tone}}, `${pass}/${total}`)
      );
    }
  }

  function renderQCDrawer(st, data) {
    if (!domRefs) return;
    const {qcBackdrop, qcBody} = domRefs;
    qcBackdrop.hidden = !st.qcDrawerOpen;
    if (!st.qcDrawerOpen) return;

    const tabs = el("div", {className: "cme-qc-tabs", role: "tablist"},
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(qcDrawerTab === "checks"),
        onClick: () => { qcDrawerTab = "checks"; renderQCDrawer(CME.state.get(), loadedData); },
      }, "QC Checks"),
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(qcDrawerTab === "matrix"),
        onClick: () => { qcDrawerTab = "matrix"; renderQCDrawer(CME.state.get(), loadedData); },
      }, "Feature Matrix"),
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(qcDrawerTab === "config"),
        onClick: () => { qcDrawerTab = "config"; renderQCDrawer(CME.state.get(), loadedData); },
      }, "Config & Export")
    );

    const content = el("div", {className: "cme-qc-drawer-body"});

    if (qcDrawerTab === "checks") {
      const actions = el("div", {className: "cme-qc-actions"},
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-primary",
          onClick: () => runQC(false),
        }, "Run All QC Checks"),
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => runQC(true),
        }, "Run Active View Checks"),
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => {
            const eff = CME.state.getEffectiveFeatures(st.activePrototype).find((e) => e.enabled);
            if (eff) {
              CME.simulateFault(eff.featureId);
              renderStage(true);
            }
          },
        }, "Simulate Live Module Crash"),
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => {
            CME.clearSimulatedFault();
            renderStage(true);
          },
        }, "Clear Simulated Faults")
      );
      content.appendChild(actions);

      if (lastQCReport) {
        const s = lastQCReport.summary;
        content.appendChild(el("div", {className: "cme-qc-summary"},
          el("div", {className: "cme-qc-stat"}, el("strong", null, s.pass), el("span", null, "Pass")),
          el("div", {className: "cme-qc-stat"}, el("strong", null, s.warn), el("span", null, "Warn")),
          el("div", {className: "cme-qc-stat"}, el("strong", null, s.fail), el("span", null, "Fail")),
          el("div", {className: "cme-qc-stat"}, el("strong", null, s.total), el("span", null, "Total"))
        ));

        const filterRow = el("div", {className: "cme-qc-actions"},
          ...[["all", "All"], ["fail", "Failures"], ["global", "Global"], ["active", "Active View"]].map(([k, label]) =>
            el("button", {
              type: "button",
              className: `cme-btn ${qcFilter === k ? "cme-btn-primary" : "cme-btn-secondary"}`,
              onClick: () => { qcFilter = k; renderQCDrawer(CME.state.get(), loadedData); },
            }, label)
          )
        );
        content.appendChild(filterRow);

        const visibleResults = lastQCReport.results.filter((r) => {
          if (qcFilter === "fail") return r.status === "fail";
          if (qcFilter === "global") return r.scope === "global";
          if (qcFilter === "active") return r.scope === st.activePrototype;
          return true;
        });

        const list = el("div", {className: "cme-qc-list"});
        for (const r of visibleResults) {
          const tone = r.status === "pass" ? "verified" : r.status === "warn" ? "warning" : "fail";
          list.appendChild(el("div", {className: "cme-qc-item"},
            el("div", {className: "cme-qc-item-head"},
              el("strong", null, r.title),
              badge(r.status.toUpperCase(), tone)
            ),
            el("div", {className: "cme-qc-item-meta"},
              el("span", null, r.scope),
              el("span", null, "·"),
              el("span", null, r.category),
              el("span", null, "·"),
              el("span", null, `${r.ms} ms`)
            ),
            el("p", null, r.detail)
          ));
        }
        content.appendChild(list);
      } else {
        content.appendChild(el("p", null, "Click 'Run All QC Checks' to verify data integrity, modularity, swapping, and fault isolation."));
      }
    } else if (qcDrawerTab === "matrix") {
      const proto = CME.getPrototype(st.activePrototype);
      if (proto) {
        const effective = CME.state.getEffectiveFeatures(proto.id);
        content.appendChild(el("div", {className: "cme-qc-actions"},
          el("strong", null, `${proto.name} (${effective.length} slots/modules)`),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-secondary",
            onClick: () => CME.state.resetPrototypeOverrides(proto.id),
          }, "Reset Defaults")
        ));

        for (const entry of effective) {
          const featDef = CME.getFeature(entry.featureId);
          if (!featDef) continue;
          const toggle = el("input", {
            type: "checkbox",
            checked: entry.enabled,
            "aria-label": `Enable ${featDef.title}`,
            onChange: (ev) => CME.state.setFeatureEnabled(proto.id, entry.featureId, ev.target.checked),
          });
          content.appendChild(el("div", {className: "cme-matrix-row"},
            el("div", {className: "cme-matrix-row-head"},
              el("label", {style: "display:flex;align-items:center;gap:8px;font-weight:600;"}, toggle, featDef.title),
              badge(`Slot: ${entry.slot}`, "info")
            ),
            el("div", {className: "cme-matrix-controls"},
              el("label", null, "Variant", buildVariantSelect(proto.id, featDef, entry.variant)),
              el("label", null, "Swap Feature", buildFeatureSwapSelect(proto.id, entry.sourceDefaultId || entry.featureId, entry.featureId))
            )
          ));
        }

        const addSelect = el("select", {"aria-label": "Feature to borrow"});
        for (const {proto: gp, features} of allFeatureOptionsGrouped()) {
          const og = el("optgroup", {label: gp.shortLabel});
          for (const f of features) og.appendChild(el("option", {value: f.id}, `${f.title} (${f.id})`));
          addSelect.appendChild(og);
        }
        const slotSelect = el("select", {"aria-label": "Target slot"});
        for (const s of proto.slots) slotSelect.appendChild(el("option", {value: s.id}, s.label || s.id));
        content.appendChild(el("div", {className: "cme-matrix-row"},
          el("strong", null, "Borrow Feature from Another View"),
          el("div", {className: "cme-matrix-controls"}, addSelect, slotSelect),
          el("button", {
            type: "button",
            className: "cme-btn cme-btn-primary",
            onClick: () => CME.state.addBorrowedFeature(proto.id, addSelect.value, slotSelect.value),
          }, "Add Borrowed Feature")
        ));
      }
    } else if (qcDrawerTab === "config") {
      const cfg = CME.state.exportConfig();
      const fileInput = el("input", {
        type: "file",
        accept: ".json,application/json",
        hidden: true,
        onChange: async (ev) => {
          const file = ev.target.files?.[0];
          if (!file) return;
          try {
            const parsed = JSON.parse(await file.text());
            CME.state.importConfig(parsed);
          } catch (err) {
            if (domRefs?.stageStatus) domRefs.stageStatus.textContent = err.message;
          }
        },
      });
      content.appendChild(fileInput);
      content.appendChild(el("div", {className: "cme-qc-actions"},
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-primary",
          onClick: () => CME.ui.downloadText("cme-workbench-config.json", JSON.stringify(cfg, null, 2), "application/json"),
        }, "Export Config JSON"),
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => { fileInput.value = ""; fileInput.click(); },
        }, "Import Config JSON"),
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => {
            if (typeof location !== "undefined") CME.ui.copyText(location.href);
          },
        }, "Copy Shareable Link"),
        lastQCReport ? el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => CME.ui.downloadText("cme-qc-report.json", JSON.stringify(lastQCReport, null, 2), "application/json"),
        }, "Export QC Report JSON") : null,
        el("button", {
          type: "button",
          className: "cme-btn cme-btn-secondary",
          onClick: () => CME.state.resetPrototypeOverrides(),
        }, "Reset All Views")
      ));
      content.appendChild(el("pre", {className: "cme-config-pre"}, JSON.stringify(cfg, null, 2)));
    }

    qcBody.replaceChildren(tabs, content);
  }

  async function runQC(activeOnly = false) {
    if (!loadedData) loadedData = await CME.data.loadAll();
    const st = CME.state.get();
    lastQCReport = activeOnly
      ? await CME.qc.runForPrototype(st.activePrototype, {data: loadedData})
      : await CME.qc.runAll({data: loadedData});
    renderHeader(st, loadedData);
    renderQCDrawer(st, loadedData);
    return lastQCReport;
  }

  function renderStage(forceRebuild = false) {
    if (!domRefs || !loadedData) return;
    const st = CME.state.get();
    const protos = orderedPrototypes();
    if (!CME.getPrototype(st.activePrototype) && protos.length) {
      CME.state.set({activePrototype: protos[0].id});
      return;
    }

    renderHeader(st, loadedData);
    renderQCDrawer(st, loadedData);

    const sig = structuralSignature(st);
    const selSig = selectionSignature(st);
    if (!forceRebuild && sig === lastStructuralSig && activeHandles.length) {
      if (selSig !== lastSelectionSig) {
        lastSelectionSig = selSig;
        for (const handle of activeHandles) {
          handle.update({data: loadedData});
        }
      }
      return;
    }

    lastStructuralSig = sig;
    lastSelectionSig = selSig;
    unmountAll();
    domRefs.stage.replaceChildren();

    if (st.comparePrototype && CME.getPrototype(st.comparePrototype)) {
      const grid = el("div", {className: "cme-compare-grid"});
      grid.appendChild(renderPrototypeColumn(st.activePrototype, st, loadedData));
      grid.appendChild(renderPrototypeColumn(st.comparePrototype, st, loadedData));
      domRefs.stage.appendChild(grid);
    } else {
      domRefs.stage.appendChild(renderPrototypeColumn(st.activePrototype, st, loadedData));
    }
  }

  function buildShell(root) {
    const tabsHost = el("nav", {className: "cme-proto-tabs", "aria-label": "Research workspaces"});
    const diseaseSelect = el("select", {
      "aria-label": "Cancer focus",
      onChange: (ev) => CME.state.set({selectedDisease: ev.target.value}),
    }, el("option", {value: ""}, "All cancer types"));
    const modelLine = el("div", {className: "cme-context-line"}, "Selected model: ACH-000424");
    const shortlistLine = el("div", {className: "cme-context-line"}, "Shortlisted models: 1");

    const swapBtn = el("button", {
      type: "button",
      className: "cme-side-btn",
      "aria-pressed": "false",
      onClick: () => {
        const st = CME.state.get();
        CME.state.set({swapEditMode: !st.swapEditMode});
      },
    }, el("span", null, "Customize modules"));

    const compareSelect = el("select", {
      className: "cme-compare-select",
      "aria-label": "Choose comparison view",
      hidden: true,
      onChange: (ev) => CME.state.set({comparePrototype: ev.target.value}),
    });

    const compareBtn = el("button", {
      type: "button",
      className: "cme-side-btn",
      "aria-pressed": "false",
      onClick: () => {
        const st = CME.state.get();
        if (st.comparePrototype) {
          CME.state.set({comparePrototype: ""});
        } else {
          const other = orderedPrototypes().find((p) => p.id !== st.activePrototype)?.id || st.activePrototype;
          CME.state.set({comparePrototype: other});
        }
      },
    }, el("span", null, "Compare views"));

    const qcBtn = el("button", {
      type: "button",
      className: "cme-side-btn",
      "aria-pressed": "false",
      onClick: () => {
        const st = CME.state.get();
        CME.state.set({qcDrawerOpen: !st.qcDrawerOpen});
      },
    }, el("span", null, "Quality control"));

    const sidebar = el("aside", {className: "cme-sidebar"},
      el("div", {className: "cme-brand-wrap"},
        el("span", {className: "cme-logo", "aria-hidden": "true"}, el("i"), el("i"), el("i"), el("i")),
        el("div", null,
          el("div", {className: "cme-brand-title"}, "Cancer Model Evaluation"),
          el("div", {className: "cme-brand-sub"}, "Research Workspace")
        )
      ),
      el("div", {className: "cme-nav-group"},
        el("div", {className: "cme-nav-label"}, "Workspace"),
        tabsHost
      ),
      el("div", {className: "cme-sidebar-context"},
        el("label", {className: "cme-context-field"}, "Cancer focus", diseaseSelect),
        el("div", {className: "cme-context-meta"}, modelLine, shortlistLine)
      ),
      el("div", {className: "cme-sidebar-footer"},
        swapBtn,
        compareBtn,
        compareSelect,
        qcBtn,
        el("a", {className: "cme-classic-link", href: "/classic"}, "Classic explorer ↗")
      )
    );

    const stageStatus = el("p", {className: "cme-stage-status", role: "status"}, "Loading research datasets…");
    const stage = el("div", {id: "cme-workbench-stage"});
    const mainEl = el("main", {className: "cme-workbench-main", id: "main-content"}, stageStatus, stage);
    const layout = el("div", {className: "cme-app-layout"}, sidebar, mainEl);

    const qcBody = el("div", {style: "display:contents;"});
    const qcDrawer = el("aside", {
      className: "cme-qc-drawer",
      role: "dialog",
      "aria-label": "Quality Control and Feature Swap Console",
    },
    el("div", {className: "cme-qc-drawer-head"},
      el("h2", null, "Quality Control & Modules"),
      el("button", {
        type: "button",
        className: "cme-btn cme-btn-secondary",
        onClick: () => CME.state.set({qcDrawerOpen: false}),
      }, "Close")
    ),
    qcBody);

    const qcBackdrop = el("div", {
      className: "cme-qc-backdrop",
      hidden: true,
      onClick: (ev) => {
        if (ev.target === qcBackdrop) CME.state.set({qcDrawerOpen: false});
      },
    }, qcDrawer);

    root.replaceChildren(layout, qcBackdrop);
    domRefs = {
      root,
      tabsHost,
      diseaseSelect,
      modelLine,
      shortlistLine,
      swapBtn,
      compareBtn,
      compareSelect,
      qcBtn,
      mainEl,
      stageStatus,
      stage,
      qcBackdrop,
      qcBody,
    };
  }

  async function boot(rootEl) {
    const root = rootEl || (typeof document !== "undefined" ? document.getElementById("cme-workbench-root") : null);
    if (!root) return null;
    if (!booted) {
      buildShell(root);
      CME.state.subscribe(() => renderStage(false));
      booted = true;
    }
    try {
      loadedData = await CME.data.loadAll();
      domRefs.stageStatus.textContent = "";
      renderStage(true);
      await runQC(false);
    } catch (err) {
      domRefs.stageStatus.textContent = `Could not initialize workbench: ${err?.message || err}`;
    }
    return {data: loadedData, qc: lastQCReport};
  }

  CME.workbench = {
    boot,
    renderStage,
    runQC,
    getMountedHandles: () => [...activeHandles],
    getLastQCReport: () => lastQCReport,
  };

  if (typeof document !== "undefined" && document.getElementById("cme-workbench-root")) {
    boot();
  }
})();
